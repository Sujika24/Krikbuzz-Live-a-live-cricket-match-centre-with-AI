import type pg from 'pg';
import { pool, withTransaction } from '../db/pool.js';

export type PredictionType = 'RUNS_BUCKET' | 'WICKET_IN_OVER' | 'BOUNDARY_IN_OVER';

export const ALLOWED_VALUES: Record<PredictionType, string[]> = {
  RUNS_BUCKET: ['0-5', '6-10', '11-15', '16+'],
  WICKET_IN_OVER: ['YES', 'NO'],
  BOUNDARY_IN_OVER: ['YES', 'NO'],
};

const POINTS_TABLE: Record<PredictionType, number> = {
  RUNS_BUCKET: 25,
  WICKET_IN_OVER: 20,
  BOUNDARY_IN_OVER: 15,
};

export interface PredictionRecord {
  id: string;
  matchId: string;
  inningsId: string;
  targetOver: number;
  predictionType: PredictionType;
  predictedValue: string;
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

export async function submitPrediction(params: {
  matchId: string;
  userId: string;
  targetOver: number;
  predictionType: PredictionType;
  predictedValue: string;
}): Promise<PredictionRecord> {
  const allowed = ALLOWED_VALUES[params.predictionType];
  if (!allowed || !allowed.includes(params.predictedValue)) {
    throw new PredictionError(
      'INVALID_VALUE',
      `Invalid value "${params.predictedValue}" for ${params.predictionType}`,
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
    const innRes = await client.query<{ legal_balls: number; status: string }>(
      `SELECT legal_balls, status FROM innings WHERE id = $1 FOR SHARE`,
      [match.current_innings_id]
    );
    const inn = innRes.rows[0];
    if (inn.status !== 'IN_PROGRESS') {
      throw new PredictionError('INNINGS_CLOSED', 'Current innings is not accepting predictions', 409);
    }

    const overStartLegalBall = (params.targetOver - 1) * 6;
    if (inn.legal_balls > overStartLegalBall || (params.targetOver === 1 && inn.legal_balls > 0)) {
      throw new PredictionError(
        'PREDICTION_WINDOW_CLOSED',
        `Prediction window for Over ${params.targetOver} has already locked.`,
        409
      );
    }
    // Strictly lock once the previous over ends (i.e., at legal_balls == overStartLegalBall if > 0)
    if (overStartLegalBall > 0 && inn.legal_balls >= overStartLegalBall) {
      throw new PredictionError(
        'PREDICTION_WINDOW_CLOSED',
        `Over ${params.targetOver} is starting now — prediction window is locked.`,
        409
      );
    }

    const upsertRes = await client.query<{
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
       ON CONFLICT (user_id, innings_id, target_over, prediction_type)
       DO UPDATE SET predicted_value = EXCLUDED.predicted_value, submitted_at = now()
       WHERE predictions.status = 'PENDING'
       RETURNING *`,
      [
        params.matchId,
        match.current_innings_id,
        params.userId,
        params.targetOver,
        params.predictionType,
        params.predictedValue,
      ]
    );

    if (upsertRes.rowCount === 0) {
      throw new PredictionError(
        'PREDICTION_ALREADY_RESOLVED',
        'This prediction has already been locked or resolved.',
        409
      );
    }

    const r = upsertRes.rows[0];
    return {
      id: r.id,
      matchId: r.match_id,
      inningsId: r.innings_id,
      targetOver: r.target_over,
      predictionType: r.prediction_type,
      predictedValue: r.predicted_value,
      status: r.status,
      pointsAwarded: r.points_awarded,
      submittedAt: r.submitted_at.toISOString(),
      resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
    };
  });
}

function getRunsBucket(totalRuns: number): string {
  if (totalRuns <= 5) return '0-5';
  if (totalRuns <= 10) return '6-10';
  if (totalRuns <= 15) return '11-15';
  return '16+';
}

export interface ResolutionSummary {
  overNumber: number;
  actualRuns: number;
  hadWicket: boolean;
  hadBoundary: boolean;
  resolvedCount: number;
  winnersCount: number;
}

/**
 * Resolves all pending predictions for a completed over inside the caller's DB transaction
 * and atomically updates leaderboard_entries.
 */
export async function resolvePredictionsForOver(
  client: pg.PoolClient,
  matchId: string,
  inningsId: string,
  completedOverNumber: number // 1-indexed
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
    if (pred.prediction_type === 'RUNS_BUCKET') {
      won = pred.predicted_value === actualBucket;
    } else if (pred.prediction_type === 'WICKET_IN_OVER') {
      won = (pred.predicted_value === 'YES') === hadWicket;
    } else if (pred.prediction_type === 'BOUNDARY_IN_OVER') {
      won = (pred.predicted_value === 'YES') === hadBoundary;
    }

    const points = won ? POINTS_TABLE[pred.prediction_type] : 0;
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
      [matchId, pred.user_id, points, won ? 1 : 0, won ? 1 : 0]
    );
  }

  return {
    overNumber: completedOverNumber,
    actualRuns,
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
    target_over: number;
    prediction_type: PredictionType;
    predicted_value: string;
    status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
    points_awarded: number;
    submitted_at: Date;
    resolved_at: Date | null;
  }>(
    `SELECT * FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY submitted_at DESC
     LIMIT 50`,
    [matchId, userId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    matchId: r.match_id,
    inningsId: r.innings_id,
    targetOver: r.target_over,
    predictionType: r.prediction_type,
    predictedValue: r.predicted_value,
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
    totalPoints: r.total_points,
    correctCount: r.correct_count,
    totalPredictions: r.total_predictions,
    accuracyPct:
      r.total_predictions > 0
        ? Math.round((r.correct_count / r.total_predictions) * 100)
        : 0,
    currentStreak: r.current_streak,
  }));
}
