import { pool } from '../db/pool.js';
import { getMatchSnapshot } from '../services/matchService.js';
import { getLeaderboard as fetchLeaderboard } from '../services/predictionService.js';
import { llmAdapter } from './llmAdapter.js';

export interface AssistantResponse {
  answer: string;
  asOfMatchSeq: number;
  overDisplay: string;
  toolsInvoked: string[];
  verificationStatus: 'VERIFIED' | 'REFUSED_OUT_OF_SCOPE' | 'FALLBACK_NUMERIC_MISMATCH';
  groundedFacts: Record<string, unknown>;
}

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|rain tomorrow|career runs|ipl 20\d\d|world cup 19|who will win the election|stock price|recipe|homework|python code)\b/i,
];

function isOutOfScope(question: string): boolean {
  return OUT_OF_SCOPE_PATTERNS.some((rx) => rx.test(question));
}

/**
 * Verifies every standalone score pattern (e.g. 42/2) or notable integer
 * mentioned in the generated answer actually exists in the grounded facts JSON.
 */
export function verifyNumericGrounding(answer: string, facts: Record<string, unknown>): boolean {
  const factsText = JSON.stringify(facts);
  const scores = answer.match(/\b\d+\/\d+\b/g) ?? [];
  for (const s of scores) {
    if (!factsText.includes(s)) return false;
  }
  const nums = answer.match(/\b\d{2,}\b/g) ?? [];
  for (const n of nums) {
    if (!factsText.includes(n)) return false;
  }
  return true;
}

/**
 * Allowlisted, parameterized read-only fact tools (never freeform LLM SQL).
 */
async function gatherGroundedFacts(matchId: string, question: string) {
  const q = question.toLowerCase();
  const toolsInvoked: string[] = [];
  const facts: Record<string, unknown> = {};

  const snap = (await getMatchSnapshot(matchId)) as {
    lastMatchSeq: number;
    match: {
      title: string;
      venue: string;
      status: string;
      resultText: string | null;
      oversPerInnings: number;
    };
    currentInnings: {
      id: string;
      inningsNumber: number;
      battingTeamName: string;
      bowlingTeamName: string;
      totalRuns: number;
      wickets: number;
      legalBalls: number;
      overDisplay: string;
      targetRuns: number | null;
      strikerName: string | null;
      nonStrikerName: string | null;
      currentBowlerName: string | null;
      isFreeHit: boolean;
    } | null;
    battingScorecard: Array<{
      fullName: string;
      runs: number;
      ballsFaced: number;
      fours: number;
      sixes: number;
      strikeRate: number;
      status: string;
      dismissalText: string | null;
    }>;
    bowlingScorecard: Array<{
      fullName: string;
      overs: string;
      runsConceded: number;
      wickets: number;
      economy: number;
      wides: number;
      noBalls: number;
    }>;
    recentDeliveries: Array<{
      overDisplay: string;
      shortTag: string;
      batterName: string;
      bowlerName: string;
      runsBat: number;
      extraType: string;
      isWicket: boolean;
      scoreAfter: number;
      wicketsAfter: number;
    }>;
  } | null;

  if (!snap) {
    throw new Error('Match not found');
  }

  toolsInvoked.push('get_match_summary');
  facts.matchSummary = {
    title: snap.match.title,
    venue: snap.match.venue,
    status: snap.match.status,
    resultText: snap.match.resultText,
    oversPerInnings: snap.match.oversPerInnings,
    score: snap.currentInnings
      ? `${snap.currentInnings.totalRuns}/${snap.currentInnings.wickets}`
      : '0/0',
    totalRuns: snap.currentInnings?.totalRuns ?? 0,
    wickets: snap.currentInnings?.wickets ?? 0,
    overs: snap.currentInnings?.overDisplay ?? '0.0',
    battingTeam: snap.currentInnings?.battingTeamName ?? '',
    bowlingTeam: snap.currentInnings?.bowlingTeamName ?? '',
    targetRuns: snap.currentInnings?.targetRuns ?? null,
    runsNeeded:
      snap.currentInnings?.targetRuns !== null && snap.currentInnings?.targetRuns !== undefined
        ? Math.max(0, snap.currentInnings.targetRuns - snap.currentInnings.totalRuns)
        : null,
    ballsLeft: snap.currentInnings
      ? Math.max(0, snap.match.oversPerInnings * 6 - snap.currentInnings.legalBalls)
      : 0,
    striker: snap.currentInnings?.strikerName ?? null,
    nonStriker: snap.currentInnings?.nonStrikerName ?? null,
    currentBowler: snap.currentInnings?.currentBowlerName ?? null,
    isFreeHit: snap.currentInnings?.isFreeHit ?? false,
  };

  if (/bat|run|score|six|four|boundar|strike|kohli|rohit|jaiswal|surya|pant|hardik|head|warner|maxwell|marsh|top|best/.test(q)) {
    toolsInvoked.push('get_batting_scorecard');
    facts.battingScorecard = snap.battingScorecard.map((b) => ({
      name: b.fullName,
      runs: b.runs,
      balls: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      status: b.status,
      dismissal: b.dismissalText,
    }));
  }

  if (/bowl|wicket|econ|over|starc|cummins|zampa|bumrah|siraj|arshdeep|hazlewood|wide|no ball|best/.test(q)) {
    toolsInvoked.push('get_bowling_scorecard');
    facts.bowlingScorecard = snap.bowlingScorecard.map((bw) => ({
      name: bw.fullName,
      overs: bw.overs,
      runsConceded: bw.runsConceded,
      wickets: bw.wickets,
      economy: bw.economy,
      wides: bw.wides,
      noBalls: bw.noBalls,
    }));
  }

  const overMatch = q.match(/over\s*(\d+)/);
  if (overMatch && snap.currentInnings) {
    const overNum = Number(overMatch[1]);
    toolsInvoked.push('get_over_breakdown');
    const ovRes = await pool.query(
      `SELECT d.total_runs, d.runs_bat, d.extra_type, d.is_wicket, p.full_name AS batter
       FROM deliveries d JOIN players p ON p.id = d.batter_id
       WHERE d.innings_id = $1 AND d.over_number = $2
       ORDER BY d.ball_in_over ASC`,
      [snap.currentInnings.id, overNum - 1]
    );
    facts.overBreakdown = {
      overNumber: overNum,
      totalRuns: ovRes.rows.reduce((s, r) => s + (r.total_runs as number), 0),
      wickets: ovRes.rows.filter((r) => r.is_wicket).length,
      deliveries: ovRes.rows,
    };
  }

  if (/last|recent|latest|previous|ball|just happened/.test(q)) {
    toolsInvoked.push('get_recent_deliveries');
    facts.recentDeliveries = snap.recentDeliveries.slice(0, 6).map((d) => ({
      over: d.overDisplay,
      tag: d.shortTag,
      batter: d.batterName,
      bowler: d.bowlerName,
      score: `${d.scoreAfter}/${d.wicketsAfter}`,
    }));
  }

  if (/leader|rank|fan|point|predict/.test(q)) {
    toolsInvoked.push('get_leaderboard');
    facts.leaderboard = await fetchLeaderboard(matchId, 5);
  }

  return {
    asOfMatchSeq: snap.lastMatchSeq,
    overDisplay: snap.currentInnings?.overDisplay ?? '0.0',
    toolsInvoked,
    facts,
  };
}

function buildDeterministicGroundedAnswer(
  question: string,
  facts: Record<string, unknown>
): string {
  const q = question.toLowerCase();
  const s = facts.matchSummary as {
    battingTeam: string;
    bowlingTeam: string;
    score: string;
    overs: string;
    status: string;
    resultText: string | null;
    targetRuns: number | null;
    runsNeeded: number | null;
    ballsLeft: number;
    striker: string | null;
    nonStriker: string | null;
    currentBowler: string | null;
  };

  if (facts.overBreakdown) {
    const ob = facts.overBreakdown as {
      overNumber: number;
      totalRuns: number;
      wickets: number;
      deliveries: unknown[];
    };
    if (ob.deliveries.length === 0) {
      return `Over ${ob.overNumber} has not been bowled yet in the current innings. Current score is ${s.battingTeam} ${s.score} (${s.overs} ov).`;
    }
    return `Over ${ob.overNumber} produced ${ob.totalRuns} runs and ${ob.wickets} wicket(s). Current score is ${s.battingTeam} ${s.score} (${s.overs} ov).`;
  }

  if (/leader|rank|fan|point|predict/.test(q) && Array.isArray(facts.leaderboard)) {
    const lb = facts.leaderboard as Array<{ username: string; totalPoints: number; correctCount: number }>;
    if (lb.length === 0) {
      return `No predictions have been resolved yet, so the leaderboard is still empty. Submit an over prediction to claim #1!`;
    }
    const top = lb.slice(0, 3).map((u, i) => `#${i + 1} ${u.username} (${u.totalPoints} pts)`).join(', ');
    return `Current top fans on the leaderboard: ${top}.`;
  }

  if (/top|highest|leading.*run|who.*bat|scorecard/.test(q) && Array.isArray(facts.battingScorecard)) {
    const batters = facts.battingScorecard as Array<{
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      status: string;
    }>;
    const sorted = [...batters].sort((a, b) => b.runs - a.runs);
    const top = sorted[0];
    if (!top) return `${s.battingTeam} are ${s.score} after ${s.overs} overs.`;
    return `Top scorer in the current innings is ${top.name} with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, ${top.status}). Total: ${s.battingTeam} ${s.score} (${s.overs} ov).`;
  }

  if (/wicket|best.*bowl|econom/.test(q) && Array.isArray(facts.bowlingScorecard)) {
    const bowlers = facts.bowlingScorecard as Array<{
      name: string;
      overs: string;
      runsConceded: number;
      wickets: number;
      economy: number;
    }>;
    const sorted = [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);
    const top = sorted[0];
    if (!top) return `${s.bowlingTeam} have taken ${s.score.split('/')[1]} wickets so far.`;
    return `Leading bowler this innings is ${top.name} with ${top.wickets} wicket(s) for ${top.runsConceded} runs in ${top.overs} overs (econ ${top.economy}).`;
  }

  if (/last|recent|latest/.test(q) && Array.isArray(facts.recentDeliveries)) {
    const recent = facts.recentDeliveries as Array<{ over: string; tag: string; batter: string }>;
    if (recent.length === 0) return `No deliveries have been bowled yet. ${s.battingTeam} are ${s.score}.`;
    const list = recent.map((d) => `${d.over}: ${d.tag}`).join(' | ');
    return `Latest deliveries: ${list}. Current score: ${s.battingTeam} ${s.score} (${s.overs} ov).`;
  }

  if (s.status === 'COMPLETED' && s.resultText) {
    return `Match completed — ${s.resultText} Final innings score: ${s.battingTeam} ${s.score} (${s.overs} ov).`;
  }

  const chaseText =
    s.targetRuns !== null
      ? ` Chasing ${s.targetRuns}, they need ${s.runsNeeded} more runs from ${s.ballsLeft} balls.`
      : '';
  const creaseText =
    s.striker && s.currentBowler
      ? ` At the crease: ${s.striker}* and ${s.nonStriker ?? 'partner'}, facing ${s.currentBowler}.`
      : '';
  return `${s.battingTeam} are ${s.score} in ${s.overs} overs against ${s.bowlingTeam}.${chaseText}${creaseText}`;
}

export async function askMatchAssistant(
  matchId: string,
  userId: string | null,
  question: string
): Promise<AssistantResponse> {
  const startedAt = Date.now();
  const cleanQuestion = question.trim().slice(0, 300);

  const metaRes = await pool.query<{ last_match_seq: string }>(
    `SELECT last_match_seq FROM matches WHERE id = $1`,
    [matchId]
  );
  if (metaRes.rowCount === 0) {
    throw new Error('Match not found');
  }
  const initialSeq = Number(metaRes.rows[0].last_match_seq);

  if (isOutOfScope(cleanQuestion)) {
    const refusal =
      'I can only answer questions about the currently recorded Krikbuzz Live match statistics, scorecards, deliveries, and leaderboard.';
    await pool.query(
      `INSERT INTO ai_interactions (
         match_id, user_id, as_of_match_seq, user_question,
         tools_invoked, grounded_facts, answer, verification_status, latency_ms
       ) VALUES ($1, $2, $3, $4, '[]'::jsonb, '{}'::jsonb, $5, 'REFUSED_OUT_OF_SCOPE', $6)`,
      [matchId, userId, initialSeq, cleanQuestion, refusal, Date.now() - startedAt]
    );
    return {
      answer: refusal,
      asOfMatchSeq: initialSeq,
      overDisplay: '0.0',
      toolsInvoked: [],
      verificationStatus: 'REFUSED_OUT_OF_SCOPE',
      groundedFacts: {},
    };
  }

  const { asOfMatchSeq, overDisplay, toolsInvoked, facts } = await gatherGroundedFacts(
    matchId,
    cleanQuestion
  );

  let answer: string;
  let verificationStatus: AssistantResponse['verificationStatus'] = 'VERIFIED';

  if (llmAdapter.providerName === 'mock') {
    answer = buildDeterministicGroundedAnswer(cleanQuestion, facts);
  } else {
    try {
      answer = await llmAdapter.generateText({
        systemPrompt:
          'You are Krikbuzz Live Match Assistant. Answer ONLY using the provided GROUNDED_FACTS JSON. Never guess or fabricate numbers, player records, weather, or external stats. If the answer is not in GROUNDED_FACTS, clearly say it is not available in the recorded match data. Keep answers under 3 concise sentences.',
        userPrompt: `QUESTION: ${cleanQuestion}\n\nGROUNDED_FACTS:\n${JSON.stringify(facts)}`,
        temperature: 0.1,
        maxOutputTokens: 180,
      });

      if (!verifyNumericGrounding(answer, facts)) {
        verificationStatus = 'FALLBACK_NUMERIC_MISMATCH';
        answer = buildDeterministicGroundedAnswer(cleanQuestion, facts);
      }
    } catch {
      answer = buildDeterministicGroundedAnswer(cleanQuestion, facts);
    }
  }

  await pool.query(
    `INSERT INTO ai_interactions (
       match_id, user_id, as_of_match_seq, user_question,
       tools_invoked, grounded_facts, answer, verification_status, latency_ms
     ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
    [
      matchId,
      userId,
      asOfMatchSeq,
      cleanQuestion,
      JSON.stringify(toolsInvoked),
      JSON.stringify(facts),
      answer,
      verificationStatus,
      Date.now() - startedAt,
    ]
  );

  return {
    answer,
    asOfMatchSeq,
    overDisplay,
    toolsInvoked,
    verificationStatus,
    groundedFacts: facts,
  };
}
