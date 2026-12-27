import type pg from 'pg';
import { pool, withTransaction } from '../db/pool.js';
import { DEMO_MATCH_ID, initializeMatchState } from '../db/seed.js';

export function resolveMatchId(idOrAlias: string): string {
  if (idOrAlias === 'demo') return DEMO_MATCH_ID;
  return idOrAlias;
}

export function publicMatchId(matchUuid: string): string {
  return matchUuid === DEMO_MATCH_ID ? 'demo' : matchUuid;
}
import { applyDelivery } from '../engine/scoringEngine.js';
import { generateFallbackCommentary } from '../engine/fallbackCommentary.js';
import {
  formatOvers,
  type DeliveryInput,
  type InningsState,
  type PlayerRef,
} from '../engine/types.js';
import { eventBus, type RealtimeMatchEvent } from '../realtime/eventBus.js';
import { snapshotCache } from '../realtime/snapshotCache.js';
import {
  getLeaderboard,
  resolvePredictionsForOver,
  voidIncompleteOverPredictions,
} from './predictionService.js';

export interface CommittedDeliveryContext {
  matchId: string;
  deliveryId: string;
  inningsNumber: number;
  overDisplay: string;
  batterName: string;
  nonStrikerName: string;
  bowlerName: string;
  fielderName: string | null;
  runsBat: number;
  extraType: string;
  runsExtra: number;
  isWicket: boolean;
  dismissalType: string | null;
  scoreAfter: number;
  wicketsAfter: number;
  targetRuns: number | null;
  ballsLeft: number;
  recentOutcomes: string[];
  fallbackCommentary: string;
}

async function appendMatchEvent(
  client: pg.PoolClient,
  matchId: string,
  eventType: string,
  payload: Record<string, unknown>
): Promise<RealtimeMatchEvent> {
  const seqRes = await client.query<{ last_match_seq: string }>(
    `UPDATE matches
     SET last_match_seq = last_match_seq + 1, updated_at = now()
     WHERE id = $1
     RETURNING last_match_seq`,
    [matchId]
  );
  const seq = Number(seqRes.rows[0].last_match_seq);

  const evRes = await client.query<{ event_id: string; created_at: Date }>(
    `INSERT INTO match_events (match_id, match_seq, event_type, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     RETURNING event_id, created_at`,
    [matchId, seq, eventType, JSON.stringify(payload)]
  );

  return {
    matchId,
    seq,
    eventId: evRes.rows[0].event_id,
    eventType,
    payload,
    ts: evRes.rows[0].created_at.toISOString(),
  };
}

async function loadSquad(client: pg.PoolClient, teamId: string): Promise<PlayerRef[]> {
  const res = await client.query<{
    id: string;
    full_name: string;
    batting_order: number;
    batting_role: PlayerRef['battingRole'];
  }>(
    `SELECT id, full_name, batting_order, batting_role
     FROM players WHERE team_id = $1 AND is_active = TRUE
     ORDER BY batting_order ASC`,
    [teamId]
  );
  return res.rows.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    battingOrder: r.batting_order,
    battingRole: r.batting_role,
  }));
}

/**
 * Authoritative transactional delivery write path.
 * Guarantees:
 * - Single-writer serialization per match via SELECT ... FOR UPDATE
 * - Strict idempotency via unique (match_id, idempotency_key)
 * - Gap-free monotonic match_seq per match
 * - Zero ghost broadcasts (publishes ONLY after COMMIT)
 */
export async function recordDelivery(
  matchId: string,
  input: DeliveryInput
): Promise<{
  duplicate: boolean;
  matchAlreadyCompleted?: boolean;
  events: RealtimeMatchEvent[];
  commentaryJob: CommittedDeliveryContext | null;
}> {
  const result = await withTransaction(async (client) => {
    const matchRes = await client.query<{
      id: string;
      status: string;
      overs_per_innings: number;
      current_innings_id: string | null;
      team_a_id: string;
      team_b_id: string;
    }>(
      `SELECT id, status, overs_per_innings, current_innings_id, team_a_id, team_b_id
       FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );

    if (matchRes.rowCount === 0) {
      throw new Error(`Match ${matchId} not found`);
    }
    const match = matchRes.rows[0];
    if (match.status === 'COMPLETED') {
      return {
        duplicate: false,
        matchAlreadyCompleted: true,
        events: [] as RealtimeMatchEvent[],
        commentaryJob: null,
      };
    }
    if (match.status !== 'LIVE' || !match.current_innings_id) {
      return { duplicate: false, events: [] as RealtimeMatchEvent[], commentaryJob: null };
    }

    // Idempotency guard
    const dupRes = await client.query(
      `SELECT id FROM deliveries WHERE match_id = $1 AND idempotency_key = $2`,
      [matchId, input.idempotencyKey]
    );
    if ((dupRes.rowCount ?? 0) > 0) {
      return { duplicate: true, events: [] as RealtimeMatchEvent[], commentaryJob: null };
    }

    const innRes = await client.query<{
      id: string;
      innings_number: 1 | 2;
      batting_team_id: string;
      bowling_team_id: string;
      target_runs: number | null;
      total_runs: number;
      wickets: number;
      legal_balls: number;
      extras_wide: number;
      extras_no_ball: number;
      extras_bye: number;
      extras_leg_bye: number;
      extras_penalty: number;
      striker_id: string;
      non_striker_id: string;
      current_bowler_id: string;
      previous_bowler_id: string | null;
      next_batter_pos: number;
      is_free_hit: boolean;
      status: InningsState['status'];
    }>(`SELECT * FROM innings WHERE id = $1 FOR UPDATE`, [match.current_innings_id]);

    const inn = innRes.rows[0];
    if (inn.status !== 'IN_PROGRESS') {
      return { duplicate: false, events: [] as RealtimeMatchEvent[], commentaryJob: null };
    }

    const currentOverIndex = Math.floor(inn.legal_balls / 6);
    const overSoFarRes = await client.query<{
      cnt: string;
      bowler_runs: string;
    }>(
      `SELECT
         COUNT(*) AS cnt,
         COALESCE(SUM(
           CASE
             WHEN extra_type = 'NONE' THEN runs_bat
             WHEN extra_type = 'WIDE' THEN runs_extra
             WHEN extra_type = 'NO_BALL' THEN runs_bat + runs_extra
             ELSE 0
           END
         ), 0) AS bowler_runs
       FROM deliveries
       WHERE innings_id = $1 AND over_number = $2`,
      [inn.id, currentOverIndex]
    );

    const battingSquad = await loadSquad(client, inn.batting_team_id);
    const bowlingSquad = await loadSquad(client, inn.bowling_team_id);
    const playerName = (id: string | null) => {
      if (!id) return null;
      return (
        battingSquad.find((p) => p.id === id)?.fullName ??
        bowlingSquad.find((p) => p.id === id)?.fullName ??
        'Player'
      );
    };

    const strikerName = playerName(inn.striker_id) ?? 'Batter';
    const nonStrikerName = playerName(inn.non_striker_id) ?? 'Non-striker';
    const bowlerName = playerName(inn.current_bowler_id) ?? 'Bowler';
    const fielderName = input.fielderId ? playerName(input.fielderId) : null;

    const currentState: InningsState = {
      inningsId: inn.id,
      inningsNumber: inn.innings_number,
      oversPerInnings: match.overs_per_innings,
      targetRuns: inn.target_runs,
      totalRuns: inn.total_runs,
      wickets: inn.wickets,
      legalBalls: inn.legal_balls,
      extrasWide: inn.extras_wide,
      extrasNoBall: inn.extras_no_ball,
      extrasBye: inn.extras_bye,
      extrasLegBye: inn.extras_leg_bye,
      extrasPenalty: inn.extras_penalty,
      strikerId: inn.striker_id,
      nonStrikerId: inn.non_striker_id,
      currentBowlerId: inn.current_bowler_id,
      previousBowlerId: inn.previous_bowler_id,
      nextBatterPos: inn.next_batter_pos,
      isFreeHit: inn.is_free_hit,
      status: inn.status,
      ballsInCurrentOver: Number(overSoFarRes.rows[0].cnt),
      runsInCurrentOverForBowler: Number(overSoFarRes.rows[0].bowler_runs),
    };

    const outcome = applyDelivery(currentState, input, battingSquad, bowlingSquad, {
      bowlerName,
      fielderName,
    });

    const d = outcome.delivery;
    const fallbackCommentary = generateFallbackCommentary({
      batterName: strikerName,
      bowlerName,
      fielderName,
      runsBat: d.runsBat,
      extraType: d.extraType,
      runsExtra: d.runsExtra,
      isWicket: d.isWicket,
      dismissalType: d.dismissalType,
      wasFreeHit: d.wasFreeHit,
      scoreAfter: d.scoreAfter,
      wicketsAfter: d.wicketsAfter,
    });

    // Allocate seq for DELIVERY_RECORDED first so deliveries.match_seq matches match_events.match_seq
    const seqRes = await client.query<{ last_match_seq: string }>(
      `UPDATE matches SET last_match_seq = last_match_seq + 1, updated_at = now()
       WHERE id = $1 RETURNING last_match_seq`,
      [matchId]
    );
    const deliverySeq = Number(seqRes.rows[0].last_match_seq);

    const insDel = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO deliveries (
         match_id, innings_id, match_seq, idempotency_key,
         over_number, ball_in_over, legal_ball_after, is_legal,
         batter_id, non_striker_id, bowler_id,
         runs_bat, extra_type, runs_extra, total_runs,
         is_wicket, dismissal_type, dismissed_player_id, fielder_id,
         score_after, wickets_after, commentary_fallback, commentary_status
       ) VALUES (
         $1, $2, $3, $4,
         $5, $6, $7, $8,
         $9, $10, $11,
         $12, $13, $14, $15,
         $16, $17, $18, $19,
         $20, $21, $22, 'PENDING'
       ) RETURNING id, created_at`,
      [
        matchId,
        inn.id,
        deliverySeq,
        d.idempotencyKey,
        d.overNumber,
        d.ballInOver,
        d.legalBallAfter,
        d.isLegal,
        d.batterId,
        d.nonStrikerId,
        d.bowlerId,
        d.runsBat,
        d.extraType,
        d.runsExtra,
        d.totalRuns,
        d.isWicket,
        d.dismissalType,
        d.dismissedPlayerId,
        d.fielderId,
        d.scoreAfter,
        d.wicketsAfter,
        fallbackCommentary,
      ]
    );

    const deliveryId = insDel.rows[0].id;

    // Update innings row
    const ns = outcome.nextState;
    await client.query(
      `UPDATE innings SET
         total_runs = $2, wickets = $3, legal_balls = $4,
         extras_wide = $5, extras_no_ball = $6, extras_bye = $7,
         extras_leg_bye = $8, extras_penalty = $9,
         striker_id = $10, non_striker_id = $11,
         current_bowler_id = $12, previous_bowler_id = $13,
         next_batter_pos = $14, is_free_hit = $15, status = $16
       WHERE id = $1`,
      [
        inn.id,
        ns.totalRuns,
        ns.wickets,
        ns.legalBalls,
        ns.extrasWide,
        ns.extrasNoBall,
        ns.extrasBye,
        ns.extrasLegBye,
        ns.extrasPenalty,
        ns.strikerId,
        ns.nonStrikerId,
        ns.currentBowlerId,
        ns.previousBowlerId,
        ns.nextBatterPos,
        ns.isFreeHit,
        ns.status,
      ]
    );

    // Update batting scorecard
    const bd = outcome.battingDelta;
    await client.query(
      `INSERT INTO batting_scorecard (innings_id, player_id, batting_position, runs, balls_faced, fours, sixes)
       VALUES ($1, $2, 1, $3, $4, $5, $6)
       ON CONFLICT (innings_id, player_id) DO UPDATE SET
         runs = batting_scorecard.runs + EXCLUDED.runs,
         balls_faced = batting_scorecard.balls_faced + EXCLUDED.balls_faced,
         fours = batting_scorecard.fours + EXCLUDED.fours,
         sixes = batting_scorecard.sixes + EXCLUDED.sixes`,
      [inn.id, bd.playerId, bd.runs, bd.ballsFaced, bd.fours, bd.sixes]
    );

    if (outcome.dismissalDelta) {
      await client.query(
        `UPDATE batting_scorecard
         SET status = 'OUT', dismissal_text = $3
         WHERE innings_id = $1 AND player_id = $2`,
        [inn.id, outcome.dismissalDelta.playerId, outcome.dismissalDelta.dismissalText]
      );
    }

    if (outcome.incomingBatter) {
      await client.query(
        `INSERT INTO batting_scorecard (innings_id, player_id, batting_position)
         VALUES ($1, $2, $3)
         ON CONFLICT (innings_id, player_id) DO NOTHING`,
        [inn.id, outcome.incomingBatter.id, outcome.incomingBatter.battingOrder]
      );
    }

    // Update bowling scorecard
    const bowd = outcome.bowlingDelta;
    await client.query(
      `INSERT INTO bowling_scorecard (
         innings_id, player_id, legal_balls, runs_conceded, wickets, wides, no_balls, maidens
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (innings_id, player_id) DO UPDATE SET
         legal_balls = bowling_scorecard.legal_balls + EXCLUDED.legal_balls,
         runs_conceded = bowling_scorecard.runs_conceded + EXCLUDED.runs_conceded,
         wickets = bowling_scorecard.wickets + EXCLUDED.wickets,
         wides = bowling_scorecard.wides + EXCLUDED.wides,
         no_balls = bowling_scorecard.no_balls + EXCLUDED.no_balls,
         maidens = bowling_scorecard.maidens + EXCLUDED.maidens`,
      [
        inn.id,
        bowd.playerId,
        bowd.legalBalls,
        bowd.runsConceded,
        bowd.wickets,
        bowd.wides,
        bowd.noBalls,
        bowd.maidens,
      ]
    );

    // Ensure next bowler exists on bowling scorecard if rotated
    if (outcome.nextBowlerId) {
      await client.query(
        `INSERT INTO bowling_scorecard (innings_id, player_id) VALUES ($1, $2)
         ON CONFLICT (innings_id, player_id) DO NOTHING`,
        [inn.id, outcome.nextBowlerId]
      );
    }

    const overDisplay = formatOvers(d.legalBallAfter);
    const shortTag = d.isWicket
      ? 'W'
      : d.extraType === 'WIDE'
        ? `${d.runsExtra}Wd`
        : d.extraType === 'NO_BALL'
          ? `${d.runsBat}Nb`
          : d.extraType === 'BYE'
            ? `${d.runsExtra}B`
            : d.extraType === 'LEG_BYE'
              ? `${d.runsExtra}Lb`
              : `${d.runsBat}`;

    const deliveryPayload = {
      delivery: {
        id: deliveryId,
        inningsId: inn.id,
        inningsNumber: inn.innings_number,
        matchSeq: deliverySeq,
        overNumber: d.overNumber,
        ballInOver: d.ballInOver,
        overDisplay: `${d.overNumber}.${d.isLegal ? ((d.legalBallAfter - 1) % 6) + 1 : d.legalBallAfter % 6}`,
        legalBallAfter: d.legalBallAfter,
        isLegal: d.isLegal,
        shortTag,
        batterId: d.batterId,
        batterName: strikerName,
        bowlerId: d.bowlerId,
        bowlerName,
        runsBat: d.runsBat,
        extraType: d.extraType,
        runsExtra: d.runsExtra,
        totalRuns: d.totalRuns,
        isWicket: d.isWicket,
        dismissalType: d.dismissalType,
        scoreAfter: d.scoreAfter,
        wicketsAfter: d.wicketsAfter,
        commentary: fallbackCommentary,
        commentarySource: 'fallback',
        commentaryVersion: 1,
        createdAt: insDel.rows[0].created_at.toISOString(),
      },
      inningsState: {
        inningsId: inn.id,
        totalRuns: ns.totalRuns,
        wickets: ns.wickets,
        legalBalls: ns.legalBalls,
        overDisplay,
        strikerId: ns.strikerId,
        nonStrikerId: ns.nonStrikerId,
        currentBowlerId: ns.currentBowlerId,
        isFreeHit: ns.isFreeHit,
        status: ns.status,
      },
      battingDelta: outcome.battingDelta,
      dismissalDelta: outcome.dismissalDelta,
      incomingBatter: outcome.incomingBatter,
      bowlingDelta: outcome.bowlingDelta,
    };

    const delEvRes = await client.query<{ event_id: string; created_at: Date }>(
      `INSERT INTO match_events (match_id, match_seq, event_type, payload)
       VALUES ($1, $2, 'DELIVERY_RECORDED', $3::jsonb)
       RETURNING event_id, created_at`,
      [matchId, deliverySeq, JSON.stringify(deliveryPayload)]
    );

    const emittedEvents: RealtimeMatchEvent[] = [
      {
        matchId,
        seq: deliverySeq,
        eventId: delEvRes.rows[0].event_id,
        eventType: 'DELIVERY_RECORDED',
        payload: deliveryPayload,
        ts: delEvRes.rows[0].created_at.toISOString(),
      },
    ];

    // Recent outcomes for AI context
    const recentRes = await client.query<{
      runs_bat: number;
      extra_type: string;
      is_wicket: boolean;
    }>(
      `SELECT runs_bat, extra_type, is_wicket
       FROM deliveries WHERE innings_id = $1
       ORDER BY match_seq DESC LIMIT 4`,
      [inn.id]
    );
    const recentOutcomes = recentRes.rows
      .slice(1)
      .reverse()
      .map((r) => (r.is_wicket ? 'W' : r.extra_type !== 'NONE' ? r.extra_type : String(r.runs_bat)));

    // Resolve predictions & emit OVER_COMPLETED
    if (outcome.overCompleted && outcome.completedOverNumber !== null) {
      const resolution = await resolvePredictionsForOver(
        client,
        matchId,
        inn.id,
        outcome.completedOverNumber
      );

      emittedEvents.push(
        await appendMatchEvent(client, matchId, 'OVER_COMPLETED', {
          inningsId: inn.id,
          inningsNumber: inn.innings_number,
          completedOver: outcome.completedOverNumber,
          nextBowlerId: outcome.nextBowlerId,
          resolution,
        })
      );

      if (resolution.resolvedCount > 0) {
        emittedEvents.push(
          await appendMatchEvent(client, matchId, 'PREDICTIONS_RESOLVED', {
            inningsId: inn.id,
            resolution,
          })
        );
      }
    }

    // Handle innings end / transition to 2nd innings / match completion
    if (outcome.inningsEnded) {
      await voidIncompleteOverPredictions(client, inn.id);

      emittedEvents.push(
        await appendMatchEvent(client, matchId, 'INNINGS_ENDED', {
          inningsId: inn.id,
          inningsNumber: inn.innings_number,
          reason: ns.status,
          totalRuns: ns.totalRuns,
          wickets: ns.wickets,
          overDisplay,
        })
      );

      if (inn.innings_number === 1) {
        // Auto-start 2nd innings for smooth continuous demo
        const targetRuns = ns.totalRuns + 1;
        const chaseSquad = bowlingSquad; // former bowlers now bat
        const defendSquad = battingSquad; // former batters now bowl
        const opener1 = chaseSquad.find((p) => p.battingOrder === 1) ?? chaseSquad[0];
        const opener2 = chaseSquad.find((p) => p.battingOrder === 2) ?? chaseSquad[1];
        const openingBowler =
          defendSquad.find((p) => p.battingRole === 'BOWLER') ?? defendSquad[defendSquad.length - 1];

        const inn2Res = await client.query<{ id: string }>(
          `INSERT INTO innings (
             match_id, innings_number, batting_team_id, bowling_team_id,
             target_runs, striker_id, non_striker_id, current_bowler_id,
             next_batter_pos, status
           ) VALUES ($1, 2, $2, $3, $4, $5, $6, $7, 3, 'IN_PROGRESS')
           RETURNING id`,
          [matchId, inn.bowling_team_id, inn.batting_team_id, targetRuns, opener1.id, opener2.id, openingBowler.id]
        );
        const inn2Id = inn2Res.rows[0].id;

        await client.query(
          `INSERT INTO batting_scorecard (innings_id, player_id, batting_position)
           VALUES ($1, $2, $3), ($1, $4, $5)`,
          [inn2Id, opener1.id, opener1.battingOrder, opener2.id, opener2.battingOrder]
        );
        await client.query(
          `INSERT INTO bowling_scorecard (innings_id, player_id) VALUES ($1, $2)`,
          [inn2Id, openingBowler.id]
        );
        await client.query(
          `UPDATE matches SET current_innings_id = $2, updated_at = now() WHERE id = $1`,
          [matchId, inn2Id]
        );

        emittedEvents.push(
          await appendMatchEvent(client, matchId, 'INNINGS_STARTED', {
            inningsId: inn2Id,
            inningsNumber: 2,
            targetRuns,
            battingTeamId: inn.bowling_team_id,
            bowlingTeamId: inn.batting_team_id,
          })
        );
      } else {
        // 2nd innings finished -> complete match
        const inn1Res = await client.query<{ total_runs: number; batting_team_id: string }>(
          `SELECT total_runs, batting_team_id FROM innings WHERE match_id = $1 AND innings_number = 1`,
          [matchId]
        );
        const inn1 = inn1Res.rows[0];
        const teamsRes = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM teams WHERE id IN ($1, $2)`,
          [inn1.batting_team_id, inn.batting_team_id]
        );
        const tName = (id: string) => teamsRes.rows.find((t) => t.id === id)?.name ?? 'Team';

        let winnerId: string | null = null;
        let resultText = 'Match Tied!';
        if (ns.totalRuns > inn1.total_runs) {
          winnerId = inn.batting_team_id;
          resultText = `${tName(winnerId)} won by ${10 - ns.wickets} wicket${10 - ns.wickets === 1 ? '' : 's'}!`;
        } else if (ns.totalRuns < inn1.total_runs) {
          winnerId = inn1.batting_team_id;
          const margin = inn1.total_runs - ns.totalRuns;
          resultText = `${tName(winnerId)} won by ${margin} run${margin === 1 ? '' : 's'}!`;
        }

        await client.query(
          `UPDATE matches
           SET status = 'COMPLETED', winner_team_id = $2, result_text = $3, updated_at = now()
           WHERE id = $1`,
          [matchId, winnerId, resultText]
        );

        emittedEvents.push(
          await appendMatchEvent(client, matchId, 'MATCH_COMPLETED', {
            winnerTeamId: winnerId,
            resultText,
          })
        );
      }
    }

    const ballsLeft = Math.max(0, match.overs_per_innings * 6 - ns.legalBalls);
    const commentaryJob: CommittedDeliveryContext = {
      matchId,
      deliveryId,
      inningsNumber: inn.innings_number,
      overDisplay: `${d.overNumber}.${d.isLegal ? ((d.legalBallAfter - 1) % 6) + 1 : d.legalBallAfter % 6}`,
      batterName: strikerName,
      nonStrikerName,
      bowlerName,
      fielderName,
      runsBat: d.runsBat,
      extraType: d.extraType,
      runsExtra: d.runsExtra,
      isWicket: d.isWicket,
      dismissalType: d.dismissalType,
      scoreAfter: d.scoreAfter,
      wicketsAfter: d.wicketsAfter,
      targetRuns: inn.target_runs,
      ballsLeft,
      recentOutcomes,
      fallbackCommentary,
    };

    return { duplicate: false, events: emittedEvents, commentaryJob };
  });

  // Publish strictly AFTER COMMIT
  if (result.events.length > 0) {
    snapshotCache.invalidate(matchId);
    for (const ev of result.events) {
      eventBus.emitMatchEvent(ev);
    }
  }

  return result;
}

export async function applyAiCommentaryUpdate(
  matchId: string,
  deliveryId: string,
  status: 'READY' | 'FAILED_VERIFICATION' | 'TIMEOUT',
  commentaryText: string | null
): Promise<void> {
  const event = await withTransaction(async (client) => {
    const updRes = await client.query<{
      commentary_version: number;
      match_seq: string;
    }>(
      `UPDATE deliveries
       SET commentary_ai = $2,
           commentary_status = $3,
           commentary_version = commentary_version + 1
       WHERE id = $1 AND match_id = $4
       RETURNING commentary_version, match_seq`,
      [deliveryId, commentaryText, status, matchId]
    );
    if (updRes.rowCount === 0 || status !== 'READY' || !commentaryText) {
      return null;
    }

    return appendMatchEvent(client, matchId, 'COMMENTARY_UPDATED', {
      deliveryId,
      deliveryMatchSeq: Number(updRes.rows[0].match_seq),
      commentary: commentaryText,
      commentarySource: 'ai',
      commentaryVersion: updRes.rows[0].commentary_version,
    });
  });

  if (event) {
    snapshotCache.invalidate(matchId);
    eventBus.emitMatchEvent(event);
  }
}

export async function listMatches() {
  const res = await pool.query(
    `SELECT
       m.id, m.title, m.venue, m.format, m.overs_per_innings, m.status, m.result_text, m.last_match_seq,
       ta.name AS team_a_name, ta.short_code AS team_a_code, ta.color_hex AS team_a_color,
       tb.name AS team_b_name, tb.short_code AS team_b_code, tb.color_hex AS team_b_color
     FROM matches m
     JOIN teams ta ON ta.id = m.team_a_id
     JOIN teams tb ON tb.id = m.team_b_id
     ORDER BY m.created_at DESC`
  );
  return res.rows.map((r) => ({
    ...r,
    uuid: r.id as string,
    id: publicMatchId(r.id as string),
  }));
}

export interface BallContractDto {
  type: 'ball';
  seq: number;
  id: string;
  matchId: string;
  innings: number;
  over: number;
  overDisplay: string;
  ballInOver: number;
  isLegal: boolean;
  batter: string;
  bowler: string;
  runs: number;
  runsBat: number;
  runsExtra: number;
  extraType: string;
  isWicket: boolean;
  dismissalType: string | null;
  score: string;
  scoreAfter: number;
  wicketsAfter: number;
  shortTag: string;
  commentary: string;
  createdAt: string;
}

export async function getBallsSince(
  matchId: string,
  sinceSeq = 0,
  limit = 500
): Promise<BallContractDto[]> {
  const resolved = resolveMatchId(matchId);
  const res = await pool.query(
    `SELECT
       d.*,
       pb.full_name AS batter_name,
       pbw.full_name AS bowler_name,
       i.innings_number
     FROM deliveries d
     JOIN players pb ON pb.id = d.batter_id
     JOIN players pbw ON pbw.id = d.bowler_id
     JOIN innings i ON i.id = d.innings_id
     WHERE d.match_id = $1 AND d.match_seq > $2
     ORDER BY d.match_seq ASC
     LIMIT $3`,
    [resolved, Math.max(0, sinceSeq), limit]
  );

  return res.rows.map((d) => ({
    type: 'ball' as const,
    seq: Number(d.match_seq),
    id: d.id as string,
    matchId: publicMatchId(d.match_id as string),
    innings: d.innings_number as number,
    over: (d.over_number as number) + 1,
    overDisplay: `${d.over_number}.${d.is_legal ? ((d.legal_ball_after - 1) % 6) + 1 : d.legal_ball_after % 6}`,
    ballInOver: d.ball_in_over as number,
    isLegal: d.is_legal as boolean,
    batter: d.batter_name as string,
    bowler: d.bowler_name as string,
    runs: d.total_runs as number,
    runsBat: d.runs_bat as number,
    runsExtra: d.runs_extra as number,
    extraType: d.extra_type as string,
    isWicket: d.is_wicket as boolean,
    dismissalType: d.dismissal_type as string | null,
    score: `${d.score_after}/${d.wickets_after}`,
    scoreAfter: d.score_after as number,
    wicketsAfter: d.wickets_after as number,
    shortTag: d.is_wicket
      ? 'W'
      : d.extra_type === 'WIDE'
        ? `${d.runs_extra}Wd`
        : d.extra_type === 'NO_BALL'
          ? `${d.runs_bat}Nb`
          : d.extra_type === 'BYE'
            ? `${d.runs_extra}B`
            : d.extra_type === 'LEG_BYE'
              ? `${d.runs_extra}Lb`
              : `${d.runs_bat}`,
    commentary: (d.commentary_ai ?? d.commentary_fallback) as string,
    createdAt: (d.created_at as Date).toISOString(),
  }));
}

export async function getMatchSnapshot(matchId: string) {
  const metaRes = await pool.query<{
    id: string;
    title: string;
    venue: string;
    format: string;
    overs_per_innings: number;
    status: string;
    result_text: string | null;
    current_innings_id: string | null;
    last_match_seq: string;
    last_chat_seq: string;
    team_a_id: string;
    team_a_name: string;
    team_a_code: string;
    team_a_color: string;
    team_b_id: string;
    team_b_name: string;
    team_b_code: string;
    team_b_color: string;
    toss_winner_id: string | null;
    toss_decision: string | null;
  }>(
    `SELECT
       m.id, m.title, m.venue, m.format, m.overs_per_innings, m.status, m.result_text,
       m.current_innings_id, m.last_match_seq, m.last_chat_seq, m.toss_winner_id, m.toss_decision,
       ta.id AS team_a_id, ta.name AS team_a_name, ta.short_code AS team_a_code, ta.color_hex AS team_a_color,
       tb.id AS team_b_id, tb.name AS team_b_name, tb.short_code AS team_b_code, tb.color_hex AS team_b_color
     FROM matches m
     JOIN teams ta ON ta.id = m.team_a_id
     JOIN teams tb ON tb.id = m.team_b_id
     WHERE m.id = $1`,
    [matchId]
  );

  if (metaRes.rowCount === 0) return null;
  const m = metaRes.rows[0];
  const lastMatchSeq = Number(m.last_match_seq);

  // Serve cached snapshot if sequence watermark matches
  const cached = snapshotCache.get<Record<string, unknown>>(matchId, lastMatchSeq);
  if (cached) return cached.data;

  const inningsRes = await pool.query(
    `SELECT
       i.*,
       bt.name AS batting_team_name, bt.short_code AS batting_team_code, bt.color_hex AS batting_team_color,
       bwt.name AS bowling_team_name, bwt.short_code AS bowling_team_code, bwt.color_hex AS bowling_team_color,
       ps.full_name AS striker_name, pns.full_name AS non_striker_name, pb.full_name AS bowler_name
     FROM innings i
     JOIN teams bt ON bt.id = i.batting_team_id
     JOIN teams bwt ON bwt.id = i.bowling_team_id
     LEFT JOIN players ps ON ps.id = i.striker_id
     LEFT JOIN players pns ON pns.id = i.non_striker_id
     LEFT JOIN players pb ON pb.id = i.current_bowler_id
     WHERE i.match_id = $1
     ORDER BY i.innings_number ASC`,
    [matchId]
  );

  const inningsList = inningsRes.rows.map((r) => ({
    id: r.id as string,
    inningsNumber: r.innings_number as number,
    battingTeamId: r.batting_team_id as string,
    battingTeamName: r.batting_team_name as string,
    battingTeamCode: r.batting_team_code as string,
    battingTeamColor: r.batting_team_color as string,
    bowlingTeamId: r.bowling_team_id as string,
    bowlingTeamName: r.bowling_team_name as string,
    bowlingTeamCode: r.bowling_team_code as string,
    targetRuns: r.target_runs as number | null,
    totalRuns: r.total_runs as number,
    wickets: r.wickets as number,
    legalBalls: r.legal_balls as number,
    overDisplay: formatOvers(r.legal_balls as number),
    extras: {
      wide: r.extras_wide as number,
      noBall: r.extras_no_ball as number,
      bye: r.extras_bye as number,
      legBye: r.extras_leg_bye as number,
      penalty: r.extras_penalty as number,
      total:
        (r.extras_wide as number) +
        (r.extras_no_ball as number) +
        (r.extras_bye as number) +
        (r.extras_leg_bye as number) +
        (r.extras_penalty as number),
    },
    strikerId: r.striker_id as string | null,
    strikerName: r.striker_name as string | null,
    nonStrikerId: r.non_striker_id as string | null,
    nonStrikerName: r.non_striker_name as string | null,
    currentBowlerId: r.current_bowler_id as string | null,
    currentBowlerName: r.bowler_name as string | null,
    isFreeHit: r.is_free_hit as boolean,
    status: r.status as string,
  }));

  const currentInnings =
    inningsList.find((i) => i.id === m.current_innings_id) ?? inningsList[inningsList.length - 1] ?? null;

  const battingRes = currentInnings
    ? await pool.query(
        `SELECT bs.*, p.full_name
         FROM batting_scorecard bs
         JOIN players p ON p.id = bs.player_id
         WHERE bs.innings_id = $1
         ORDER BY bs.batting_position ASC`,
        [currentInnings.id]
      )
    : { rows: [] };

  const bowlingRes = currentInnings
    ? await pool.query(
        `SELECT bw.*, p.full_name
         FROM bowling_scorecard bw
         JOIN players p ON p.id = bw.player_id
         WHERE bw.innings_id = $1
         ORDER BY p.batting_order ASC`,
        [currentInnings.id]
      )
    : { rows: [] };

  const deliveriesRes = await pool.query(
    `SELECT
       d.*,
       pb.full_name AS batter_name,
       pbw.full_name AS bowler_name,
       i.innings_number
     FROM deliveries d
     JOIN players pb ON pb.id = d.batter_id
     JOIN players pbw ON pbw.id = d.bowler_id
     JOIN innings i ON i.id = d.innings_id
     WHERE d.match_id = $1
     ORDER BY d.match_seq DESC
     LIMIT 40`,
    [matchId]
  );

  const recentDeliveries = deliveriesRes.rows.map((d) => ({
    id: d.id as string,
    inningsId: d.innings_id as string,
    inningsNumber: d.innings_number as number,
    matchSeq: Number(d.match_seq),
    overNumber: d.over_number as number,
    ballInOver: d.ball_in_over as number,
    overDisplay: `${d.over_number}.${d.is_legal ? ((d.legal_ball_after - 1) % 6) + 1 : d.legal_ball_after % 6}`,
    legalBallAfter: d.legal_ball_after as number,
    isLegal: d.is_legal as boolean,
    shortTag: d.is_wicket
      ? 'W'
      : d.extra_type === 'WIDE'
        ? `${d.runs_extra}Wd`
        : d.extra_type === 'NO_BALL'
          ? `${d.runs_bat}Nb`
          : d.extra_type === 'BYE'
            ? `${d.runs_extra}B`
            : d.extra_type === 'LEG_BYE'
              ? `${d.runs_extra}Lb`
              : `${d.runs_bat}`,
    batterId: d.batter_id as string,
    batterName: d.batter_name as string,
    bowlerId: d.bowler_id as string,
    bowlerName: d.bowler_name as string,
    runsBat: d.runs_bat as number,
    extraType: d.extra_type as string,
    runsExtra: d.runs_extra as number,
    totalRuns: d.total_runs as number,
    isWicket: d.is_wicket as boolean,
    dismissalType: d.dismissal_type as string | null,
    scoreAfter: d.score_after as number,
    wicketsAfter: d.wickets_after as number,
    commentary: (d.commentary_ai ?? d.commentary_fallback) as string,
    commentarySource: d.commentary_ai ? 'ai' : 'fallback',
    commentaryVersion: d.commentary_version as number,
    createdAt: (d.created_at as Date).toISOString(),
  }));

  const leaderboard = await getLeaderboard(matchId, 15);

  const snapshot = {
    lastMatchSeq,
    lastChatSeq: Number(m.last_chat_seq),
    match: {
      id: m.id,
      title: m.title,
      venue: m.venue,
      format: m.format,
      oversPerInnings: m.overs_per_innings,
      status: m.status,
      resultText: m.result_text,
      tossWinnerId: m.toss_winner_id,
      tossDecision: m.toss_decision,
      teamA: { id: m.team_a_id, name: m.team_a_name, code: m.team_a_code, color: m.team_a_color },
      teamB: { id: m.team_b_id, name: m.team_b_name, code: m.team_b_code, color: m.team_b_color },
    },
    innings: inningsList,
    currentInnings,
    battingScorecard: battingRes.rows.map((r) => ({
      playerId: r.player_id as string,
      fullName: r.full_name as string,
      battingPosition: r.batting_position as number,
      runs: r.runs as number,
      ballsFaced: r.balls_faced as number,
      fours: r.fours as number,
      sixes: r.sixes as number,
      strikeRate:
        r.balls_faced > 0 ? Number(((r.runs / r.balls_faced) * 100).toFixed(1)) : 0,
      status: r.status as string,
      dismissalText: r.dismissal_text as string | null,
    })),
    bowlingScorecard: bowlingRes.rows.map((r) => ({
      playerId: r.player_id as string,
      fullName: r.full_name as string,
      legalBalls: r.legal_balls as number,
      overs: formatOvers(r.legal_balls as number),
      runsConceded: r.runs_conceded as number,
      wickets: r.wickets as number,
      wides: r.wides as number,
      noBalls: r.no_balls as number,
      maidens: r.maidens as number,
      economy:
        r.legal_balls > 0
          ? Number(((r.runs_conceded / r.legal_balls) * 6).toFixed(2))
          : 0,
    })),
    recentDeliveries,
    leaderboard,
  };

  snapshotCache.set(matchId, lastMatchSeq, snapshot);
  return snapshot;
}

export async function getDeltaEvents(
  matchId: string,
  fromSeq: number,
  limit = 200
): Promise<{ events: RealtimeMatchEvent[]; truncated: boolean }> {
  const res = await pool.query<{
    match_seq: string;
    event_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    created_at: Date;
  }>(
    `SELECT match_seq, event_id, event_type, payload, created_at
     FROM match_events
     WHERE match_id = $1 AND match_seq >= $2
     ORDER BY match_seq ASC
     LIMIT $3`,
    [matchId, fromSeq, limit + 1]
  );

  const truncated = res.rows.length > limit;
  const rows = truncated ? res.rows.slice(0, limit) : res.rows;
  return {
    truncated,
    events: rows.map((r) => ({
      matchId,
      seq: Number(r.match_seq),
      eventId: r.event_id,
      eventType: r.event_type,
      payload: r.payload,
      ts: r.created_at.toISOString(),
    })),
  };
}

export async function resetMatch(matchId: string): Promise<void> {
  await withTransaction(async (client) => {
    const matchRes = await client.query<{ team_a_id: string; team_b_id: string }>(
      `SELECT team_a_id, team_b_id FROM matches WHERE id = $1 FOR UPDATE`,
      [matchId]
    );
    if (matchRes.rowCount === 0) throw new Error('Match not found');
    const { team_a_id, team_b_id } = matchRes.rows[0];

    const teamAPlayers = (
      await client.query<{ id: string; batting_order: number; batting_role: string }>(
        `SELECT id, batting_order, batting_role FROM players WHERE team_id = $1 ORDER BY batting_order`,
        [team_a_id]
      )
    ).rows;
    const teamBPlayers = (
      await client.query<{ id: string; batting_order: number; batting_role: string }>(
        `SELECT id, batting_order, batting_role FROM players WHERE team_id = $1 ORDER BY batting_order`,
        [team_b_id]
      )
    ).rows;

    await initializeMatchState(client, matchId, team_a_id, team_b_id, teamAPlayers, teamBPlayers, true);
  });

  snapshotCache.invalidate(matchId);
  eventBus.emitMatchEvent({
    matchId,
    seq: 1,
    eventId: `reset-${Date.now()}`,
    eventType: 'MATCH_RESET',
    payload: { resetAt: new Date().toISOString() },
    ts: new Date().toISOString(),
  });
}
