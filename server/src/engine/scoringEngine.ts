import type {
  DeliveryInput,
  DeliveryOutcome,
  DismissalType,
  InningsState,
  PlayerRef,
} from './types.js';

const FREE_HIT_LEGAL_DISMISSALS = new Set<DismissalType>([
  'RUN_OUT',
  'OBSTRUCTING',
  'HIT_TWICE',
]);

const BOWLER_CREDITED_DISMISSALS = new Set<DismissalType>([
  'BOWLED',
  'CAUGHT',
  'LBW',
  'STUMPED',
  'HIT_WICKET',
]);

export function formatDismissalText(
  dismissalType: DismissalType,
  bowlerName: string,
  fielderName?: string | null
): string {
  switch (dismissalType) {
    case 'BOWLED':
      return `b ${bowlerName}`;
    case 'CAUGHT':
      return fielderName ? `c ${fielderName} b ${bowlerName}` : `c & b ${bowlerName}`;
    case 'LBW':
      return `lbw b ${bowlerName}`;
    case 'STUMPED':
      return fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
    case 'HIT_WICKET':
      return `hit wkt b ${bowlerName}`;
    case 'RUN_OUT':
      return fielderName ? `run out (${fielderName})` : `run out`;
    case 'OBSTRUCTING':
      return `obstructing the field`;
    case 'HIT_TWICE':
      return `hit the ball twice`;
    case 'TIMED_OUT':
      return `timed out`;
  }
}

export function pickNextBowler(
  bowlingSquad: PlayerRef[],
  previousBowlerId: string
): string {
  const eligible = bowlingSquad.filter(
    (p) => p.battingRole === 'BOWLER' || p.battingRole === 'ALL_ROUNDER'
  );
  if (eligible.length > 1) {
    const prevIdx = eligible.findIndex((c) => c.id === previousBowlerId);
    const chosen = eligible[(prevIdx + 1) % eligible.length];
    return chosen.id;
  }
  const fallback = bowlingSquad.find((p) => p.id !== previousBowlerId);
  return fallback ? fallback.id : previousBowlerId;
}

/**
 * Pure, deterministic cricket scoring state machine.
 * Enforces legal vs. illegal ball counting, extras, free hits, strike rotation,
 * end-of-over double swap cancellation, maiden overs, wickets, and innings endings.
 */
export function applyDelivery(
  state: InningsState,
  input: DeliveryInput,
  battingSquad: PlayerRef[],
  bowlingSquad: PlayerRef[],
  names: { bowlerName: string; fielderName?: string | null }
): DeliveryOutcome {
  if (state.status !== 'IN_PROGRESS') {
    throw new Error(`Cannot apply delivery when innings status is ${state.status}`);
  }

  // Validate delivery inputs
  if (input.runsBat < 0 || input.runsBat > 6) {
    throw new Error(`Invalid runsBat: ${input.runsBat}`);
  }
  if (input.runsExtra < 0) {
    throw new Error(`Invalid runsExtra: ${input.runsExtra}`);
  }

  const wasFreeHit = state.isFreeHit;
  const extraType = input.extraType;

  let runsBat = input.runsBat;
  let runsExtra = input.runsExtra;

  // Normalize invariants by extra type
  if (extraType === 'WIDE') {
    runsBat = 0;
    if (runsExtra < 1) runsExtra = 1;
  } else if (extraType === 'NO_BALL') {
    if (runsExtra < 1) runsExtra = 1;
  } else if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    runsBat = 0;
    if (runsExtra < 1) runsExtra = 1;
  } else if (extraType === 'PENALTY') {
    runsBat = 0;
    if (runsExtra < 1) runsExtra = 5;
  } else {
    runsExtra = 0;
  }

  const isLegal =
    extraType === 'NONE' || extraType === 'BYE' || extraType === 'LEG_BYE';

  // Free hit enforcement: suppress illegal dismissals
  let isWicket = input.isWicket;
  let dismissalType: DismissalType | null = input.isWicket
    ? (input.dismissalType ?? 'BOWLED')
    : null;

  if (isWicket && extraType === 'WIDE' && dismissalType !== 'STUMPED' && dismissalType !== 'RUN_OUT' && dismissalType !== 'HIT_WICKET' && dismissalType !== 'OBSTRUCTING') {
    isWicket = false;
    dismissalType = null;
  }

  if (isWicket && wasFreeHit && dismissalType && !FREE_HIT_LEGAL_DISMISSALS.has(dismissalType)) {
    isWicket = false;
    dismissalType = null;
  }

  if (isWicket && extraType === 'NO_BALL' && dismissalType && !FREE_HIT_LEGAL_DISMISSALS.has(dismissalType)) {
    isWicket = false;
    dismissalType = null;
  }

  const overNumber = Math.floor(state.legalBalls / 6);
  const ballInOver = state.ballsInCurrentOver + 1;
  const legalBallAfter = state.legalBalls + (isLegal ? 1 : 0);
  const totalRunsOnBall = runsBat + runsExtra;
  const scoreAfter = state.totalRuns + totalRunsOnBall;
  const wicketsAfter = state.wickets + (isWicket ? 1 : 0);

  // Batter stats
  const batterFaced = extraType !== 'WIDE' && extraType !== 'PENALTY' ? 1 : 0;
  const fours = runsBat === 4 ? 1 : 0;
  const sixes = runsBat === 6 ? 1 : 0;

  // Bowler stats
  let bowlerRunsConceded = 0;
  if (extraType === 'NONE') bowlerRunsConceded = runsBat;
  else if (extraType === 'WIDE') bowlerRunsConceded = runsExtra;
  else if (extraType === 'NO_BALL') bowlerRunsConceded = runsBat + runsExtra;
  // BYE, LEG_BYE, PENALTY are 0 runs conceded by bowler

  const bowlerWicket =
    isWicket && dismissalType && BOWLER_CREDITED_DISMISSALS.has(dismissalType)
      ? 1
      : 0;

  const overCompleted = isLegal && legalBallAfter % 6 === 0;
  const newRunsInOver = state.runsInCurrentOverForBowler + bowlerRunsConceded;
  const maidens = overCompleted && newRunsInOver === 0 ? 1 : 0;

  // Free hit state transition
  const freeHitTriggered = extraType === 'NO_BALL';
  const nextIsFreeHit = freeHitTriggered
    ? true
    : isLegal
      ? false
      : wasFreeHit; // A wide on a free hit preserves the free hit!

  // Strike rotation due to runs completed on this ball
  let runsForStrikeSwap = 0;
  if (extraType === 'NONE' || extraType === 'NO_BALL') {
    runsForStrikeSwap = runsBat;
  } else if (extraType === 'WIDE') {
    // 1 wide stays on same end; extra runs run (wide+1 => 2 total) swap strike
    runsForStrikeSwap = Math.max(0, runsExtra - 1);
  } else if (extraType === 'BYE' || extraType === 'LEG_BYE') {
    runsForStrikeSwap = runsExtra;
  }

  let nextStrikerId = state.strikerId;
  let nextNonStrikerId = state.nonStrikerId;

  if (isWicket && dismissalType === 'RUN_OUT' && input.crossedOnRunOut) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  } else if (runsForStrikeSwap % 2 === 1) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  // Wicket replacement
  let dismissedPlayerId: string | null = null;
  let dismissalDelta: DeliveryOutcome['dismissalDelta'] = null;
  let incomingBatter: PlayerRef | null = null;
  let nextBatterPos = state.nextBatterPos;

  if (isWicket && dismissalType) {
    const outEnd = input.dismissedEnd ?? 'STRIKER';
    dismissedPlayerId = outEnd === 'NON_STRIKER' ? state.nonStrikerId : state.strikerId;
    dismissalDelta = {
      playerId: dismissedPlayerId,
      dismissalText: formatDismissalText(dismissalType, names.bowlerName, names.fielderName),
    };

    if (wicketsAfter < 10) {
      const nextBatter =
        battingSquad.find((p) => p.battingOrder === nextBatterPos) ??
        battingSquad.find(
          (p) =>
            p.id !== nextStrikerId &&
            p.id !== nextNonStrikerId &&
            p.id !== dismissedPlayerId
        ) ??
        null;

      if (nextBatter) {
        incomingBatter = nextBatter;
        nextBatterPos = Math.max(nextBatterPos + 1, nextBatter.battingOrder + 1);
        if (nextStrikerId === dismissedPlayerId) {
          nextStrikerId = nextBatter.id;
        } else {
          nextNonStrikerId = nextBatter.id;
        }
      }
    }
  }

  // End-of-over strike swap (applies AFTER run-based swap so 1 run on ball 6 cancels out!)
  if (overCompleted) {
    [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
  }

  // Check innings termination conditions (order matters: target chase wins immediately!)
  let nextStatus: InningsState['status'] = 'IN_PROGRESS';
  const maxLegalBalls = state.oversPerInnings * 6;
  if (state.targetRuns !== null && scoreAfter >= state.targetRuns) {
    nextStatus = 'TARGET_CHASED';
  } else if (wicketsAfter >= 10) {
    nextStatus = 'ALL_OUT';
  } else if (legalBallAfter >= maxLegalBalls) {
    nextStatus = 'OVERS_COMPLETED';
  }

  const inningsEnded = nextStatus !== 'IN_PROGRESS';

  // Pick next bowler if over completed and innings continues
  let nextBowlerId = state.currentBowlerId;
  let nextPreviousBowlerId = state.previousBowlerId;
  if (overCompleted && !inningsEnded) {
    nextPreviousBowlerId = state.currentBowlerId;
    nextBowlerId = pickNextBowler(bowlingSquad, state.currentBowlerId);
  }

  const nextState: InningsState = {
    ...state,
    totalRuns: scoreAfter,
    wickets: wicketsAfter,
    legalBalls: legalBallAfter,
    extrasWide: state.extrasWide + (extraType === 'WIDE' ? runsExtra : 0),
    extrasNoBall: state.extrasNoBall + (extraType === 'NO_BALL' ? runsExtra : 0),
    extrasBye: state.extrasBye + (extraType === 'BYE' ? runsExtra : 0),
    extrasLegBye: state.extrasLegBye + (extraType === 'LEG_BYE' ? runsExtra : 0),
    extrasPenalty: state.extrasPenalty + (extraType === 'PENALTY' ? runsExtra : 0),
    strikerId: nextStrikerId,
    nonStrikerId: nextNonStrikerId,
    currentBowlerId: nextBowlerId,
    previousBowlerId: nextPreviousBowlerId,
    nextBatterPos,
    isFreeHit: nextIsFreeHit,
    status: nextStatus,
    ballsInCurrentOver: overCompleted ? 0 : ballInOver,
    runsInCurrentOverForBowler: overCompleted ? 0 : newRunsInOver,
  };

  return {
    nextState,
    delivery: {
      idempotencyKey: input.idempotencyKey,
      overNumber,
      ballInOver,
      legalBallAfter,
      isLegal,
      batterId: state.strikerId,
      nonStrikerId: state.nonStrikerId,
      bowlerId: state.currentBowlerId,
      runsBat,
      extraType,
      runsExtra,
      totalRuns: totalRunsOnBall,
      isWicket,
      dismissalType,
      dismissedPlayerId,
      fielderId: input.fielderId ?? null,
      scoreAfter,
      wicketsAfter,
      freeHitTriggered,
      wasFreeHit,
    },
    battingDelta: {
      playerId: state.strikerId,
      runs: runsBat,
      ballsFaced: batterFaced,
      fours,
      sixes,
    },
    dismissalDelta,
    incomingBatter,
    bowlingDelta: {
      playerId: state.currentBowlerId,
      legalBalls: isLegal ? 1 : 0,
      runsConceded: bowlerRunsConceded,
      wickets: bowlerWicket,
      wides: extraType === 'WIDE' ? runsExtra : 0,
      noBalls: extraType === 'NO_BALL' ? 1 : 0,
      maidens,
    },
    overCompleted,
    completedOverNumber: overCompleted ? overNumber + 1 : null,
    inningsEnded,
    nextBowlerId: overCompleted && !inningsEnded ? nextBowlerId : null,
  };
}
