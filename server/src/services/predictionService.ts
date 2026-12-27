import type pg from 'pg';
import { pool, withTransaction } from '../db/pool.js';

export type PredictionType = 'RUNS_BUCKET' | 'WICKET_IN_OVER' | 'BOUNDARY_IN_OVER';
export type RunsBucket = '0-5' | '6-10' | '11+';

export const RUNS_BUCKETS: RunsBucket[] = ['0-5', '6-10', '11+'];

export const ALLOWED_VALUES: Record<PredictionType, string[]> = {
  RUNS_BUCKET: RUNS_BUCKETS,
  WICKET_IN_OVER: ['YES', 'NO'],
  BOUNDARY_IN_OVER: ['YES', 'NO'],
};

const POINTS_TABLE: Record<PredictionType, number> = {
  RUNS_BUCKET: 10,
  WICKET_IN_OVER: 10,
  BOUNDARY_IN_OVER: 10,
};

export interface PredictionRecord {
  id: string;
  matchId: string;
  inningsId: string;
  inningsNumber: number;
  targetOver: number;
  predictionType: PredictionType;
  predictedValue: string;
  bucket: string;
  status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
  pointsAwarded: number;
  submittedAt: string;
  resolvedAt: string | null;
}

export class PredictionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
  }
}

export function getRunsBucket(totalRuns: number): RunsBucket {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  return '11+';
}

export function scoreRunsBucket(predicted: string, actual: RunsBucket): {
  points: number;
  won: boolean;
} {
  const pIdx = RUNS_BUCKETS.indexOf(predicted as RunsBucket);
  const aIdx = RUNS_BUCKETS.indexOf(actual);
  if (pIdx === -1 || aIdx === -1) return { points: 0, won: false };
  const diff = Math.abs(pIdx - aIdx);
  if (diff === 0) return { points: 10, won: true };
  if (diff === 1) return { points: 3, won: true };
  return { points: 0, won: false };
}

export async function submitPrediction(params: {
  matchId: string;
  userId: string;
  inningsNumber?: number;
  targetOver: number;
  predictionType: PredictionType;
  predictedValue: string;
}): Promise<PredictionRecord> {
  const allowed = ALLOWED_VALUES[params.predictionType];
  if (!allowed || !allowed.includes(params.predictedValue)) {
    throw new PredictionError(
      'INVALID_VALUE',
      `Invalid value "${params.predictedValue}" for ${params.predictionType}. Allowed: ${allowed?.join(', ')}`,
      400
    );
  }

  return withTransaction(async (client) => {
    const matchRes = await client.query<{
      status: string;
      current_innings_id: string | null;
      overs_per_innings: number;
    }>(
      `SELECT status, current_innings_id, overs_per_innings
       FROM matches WHERE id = $1 FOR SHARE`,
      [params.matchId]
    );
    if (matchRes.rowCount === 0) {
      throw new PredictionError('MATCH_NOT_FOUND', 'Match not found', 404);
    }
    const match = matchRes.rows[0];
    if (match.status !== 'LIVE' || !match.current_innings_id) {
      throw new PredictionError('MATCH_NOT_LIVE', 'Predictions are only open during live play', 409);
    }

    if (params.targetOver < 1 || params.targetOver > match.overs_per_innings) {
      throw new PredictionError(
        'INVALID_OVER',
        `Target over must be between 1 and ${match.overs_per_innings}`,
        400
      );
    }

    // FOR SHARE prevents the 6th legal ball of the previous over from racing past this check
    const innRes = await client.query<{
      id: string;
      innings_number: number;
      legal_balls: number;
      status: string;
    }>(
      `SELECT id, innings_number, legal_balls, status FROM innings WHERE id = $1 FOR SHARE`,
      [match.current_innings_id]
    );
    const inn = innRes.rows[0];
    if (inn.status !== 'IN_PROGRESS') {
      throw new PredictionError('INNINGS_CLOSED', 'Current innings is not accepting predictions', 409);
    }

    if (params.inningsNumber !== undefined && params.inningsNumber !== inn.innings_number) {
      throw new PredictionError(
        'INVALID_INNINGS',
        `Innings ${params.inningsNumber} is not currently accepting predictions (active innings is ${inn.innings_number}).`,
        409
      );
    }

    // Lock when the target over starts: over 1 locks once legal_balls > 0; over N>=2 locks once legal_balls >= (N-1)*6
    const overStartLegalBall = (params.targetOver - 1) * 6;
    if (
      (params.targetOver === 1 && inn.legal_balls > 0) ||
      (params.targetOver > 1 && inn.legal_balls >= overStartLegalBall)
    ) {
      throw new PredictionError(
        'PREDICTION_WINDOW_CLOSED',
        `Prediction window for Over ${params.targetOver} is locked.`,
        409
      );
    }

    // Strict one prediction per fan per over (no silent overwrite / no duplicates)
    const existing = await client.query(
      `SELECT id FROM predictions
       WHERE user_id = $1 AND innings_id = $2 AND target_over = $3 AND prediction_type = $4`,
      [params.userId, inn.id, params.targetOver, params.predictionType]
    );
    if ((existing.rowCount ?? 0) > 0) {
      throw new PredictionError(
        'DUPLICATE_PREDICTION',
        `You have already submitted a prediction for Over ${params.targetOver}.`,
        409
      );
    }

    const insRes = await client.query<{
      id: string;
      match_id: string;
      innings_id: string;
      target_over: number;
      prediction_type: PredictionType;
      predicted_value: string;
      status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
      points_awarded: number;
      submitted_at: Date;
      resolved_at: Date | null;
    }>(
      `INSERT INTO predictions (match_id, innings_id, user_id, target_over, prediction_type, predicted_value)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        params.matchId,
        inn.id,
        params.userId,
        params.targetOver,
        params.predictionType,
        params.predictedValue,
      ]
    );

    const r = insRes.rows[0];
    return {
      id: r.id,
      matchId: r.match_id,
      inningsId: r.innings_id,
      inningsNumber: inn.innings_number,
      targetOver: r.target_over,
      predictionType: r.prediction_type,
      predictedValue: r.predicted_value,
      bucket: r.predicted_value,
      status: r.status,
      pointsAwarded: r.points_awarded,
      submittedAt: r.submitted_at.toISOString(),
      resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
    };
  });
}

export interface ResolutionSummary {
  overNumber: number;
  actualRuns: number;
  actualBucket: RunsBucket;
  hadWicket: boolean;
  hadBoundary: boolean;
  resolvedCount: number;
  winnersCount: number;
}

/**
 * Resolves all pending predictions for a completed over inside the caller's DB transaction
 * and atomically updates leaderboard_entries.
 * RUNS_BUCKET scoring: 10 points for exact match, 3 points for adjacent bucket, 0 otherwise.
 */
export async function resolvePredictionsForOver(
  client: pg.PoolClient,
  matchId: string,
  inningsId: string,
  completedOverNumber: number
): Promise<ResolutionSummary> {
  const zeroIndexedOver = completedOverNumber - 1;

  const statsRes = await client.query<{
    total_runs: string;
    wickets: string;
    boundaries: string;
  }>(
    `SELECT
       COALESCE(SUM(total_runs), 0) AS total_runs,
       COUNT(*) FILTER (WHERE is_wicket = TRUE) AS wickets,
       COUNT(*) FILTER (WHERE runs_bat IN (4, 6)) AS boundaries
     FROM deliveries
     WHERE innings_id = $1 AND over_number = $2`,
    [inningsId, zeroIndexedOver]
  );

  const actualRuns = Number(statsRes.rows[0].total_runs);
  const hadWicket = Number(statsRes.rows[0].wickets) > 0;
  const hadBoundary = Number(statsRes.rows[0].boundaries) > 0;
  const actualBucket = getRunsBucket(actualRuns);

  const pendingRes = await client.query<{
    id: string;
    user_id: string;
    prediction_type: PredictionType;
    predicted_value: string;
  }>(
    `SELECT id, user_id, prediction_type, predicted_value
     FROM predictions
     WHERE innings_id = $1 AND target_over = $2 AND status = 'PENDING'
     FOR UPDATE`,
    [inningsId, completedOverNumber]
  );

  let winnersCount = 0;

  for (const pred of pendingRes.rows) {
    let won = false;
    let points = 0;

    if (pred.prediction_type === 'RUNS_BUCKET') {
      const scored = scoreRunsBucket(pred.predicted_value, actualBucket);
      points = scored.points;
      won = scored.won;
    } else if (pred.prediction_type === 'WICKET_IN_OVER') {
      won = (pred.predicted_value === 'YES') === hadWicket;
      points = won ? POINTS_TABLE.WICKET_IN_OVER : 0;
    } else if (pred.prediction_type === 'BOUNDARY_IN_OVER') {
      won = (pred.predicted_value === 'YES') === hadBoundary;
      points = won ? POINTS_TABLE.BOUNDARY_IN_OVER : 0;
    }

    const status = won ? 'WON' : 'LOST';
    if (won) winnersCount += 1;

    await client.query(
      `UPDATE predictions
       SET status = $2, points_awarded = $3, resolved_at = now()
       WHERE id = $1`,
      [pred.id, status, points]
    );

    await client.query(
      `INSERT INTO leaderboard_entries (
         match_id, user_id, total_points, correct_count, total_predictions, current_streak, updated_at
       ) VALUES ($1, $2, $3, $4, 1, $5, now())
       ON CONFLICT (match_id, user_id) DO UPDATE SET
         total_points = leaderboard_entries.total_points + EXCLUDED.total_points,
         correct_count = leaderboard_entries.correct_count + EXCLUDED.correct_count,
         total_predictions = leaderboard_entries.total_predictions + 1,
         current_streak = CASE
           WHEN EXCLUDED.correct_count = 1 THEN leaderboard_entries.current_streak + 1
           ELSE 0
         END,
         updated_at = now()`,
      [matchId, pred.user_id, points, points === 10 ? 1 : 0, won ? 1 : 0]
    );
  }

  return {
    overNumber: completedOverNumber,
    actualRuns,
    actualBucket,
    hadWicket,
    hadBoundary,
    resolvedCount: pendingRes.rows.length,
    winnersCount,
  };
}

export async function voidIncompleteOverPredictions(
  client: pg.PoolClient,
  inningsId: string
): Promise<number> {
  const res = await client.query(
    `UPDATE predictions
     SET status = 'VOID', points_awarded = 0, resolved_at = now()
     WHERE innings_id = $1 AND status = 'PENDING'`,
    [inningsId]
  );
  return res.rowCount ?? 0;
}

export async function getUserPredictions(
  matchId: string,
  userId: string
): Promise<PredictionRecord[]> {
  const res = await pool.query<{
    id: string;
    match_id: string;
    innings_id: string;
    innings_number: number;
    target_over: number;
    prediction_type: PredictionType;
    predicted_value: string;
    status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
    points_awarded: number;
    submitted_at: Date;
    resolved_at: Date | null;
  }>(
    `SELECT p.*, i.innings_number
     FROM predictions p
     JOIN innings i ON i.id = p.innings_id
     WHERE p.match_id = $1 AND p.user_id = $2
     ORDER BY p.submitted_at DESC
     LIMIT 50`,
    [matchId, userId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    matchId: r.match_id,
    inningsId: r.innings_id,
    inningsNumber: r.innings_number,
    targetOver: r.target_over,
    predictionType: r.prediction_type,
    predictedValue: r.predicted_value,
    bucket: r.predicted_value,
    status: r.status,
    pointsAwarded: r.points_awarded,
    submittedAt: r.submitted_at.toISOString(),
    resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
  }));
}

export async function getLeaderboard(matchId: string, limit = 20) {
  const res = await pool.query<{
    user_id: string;
    username: string;
    total_points: number;
    correct_count: number;
    total_predictions: number;
    current_streak: number;
  }>(
    `SELECT l.user_id, u.username, l.total_points, l.correct_count, l.total_predictions, l.current_streak
     FROM leaderboard_entries l
     JOIN users u ON u.id = l.user_id
     WHERE l.match_id = $1
     ORDER BY l.total_points DESC, l.correct_count DESC, l.updated_at ASC
     LIMIT $2`,
    [matchId, limit]
  );

  return res.rows.map((r, idx) => ({
    rank: idx + 1,
    userId: r.user_id,
    username: r.username,
    name: r.username,
    totalPoints: r.total_points,
    points: r.total_points,
    correctCount: r.correct_count,
    totalPredictions: r.total_predictions,
    accuracyPct:
      r.total_predictions > 0
        ? Math.round((r.correct_count / r.total_predictions) * 100)
        : 0,
    currentStreak: r.current_streak,
  }));
}
