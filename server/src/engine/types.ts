export type ExtraType = 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE' | 'PENALTY';

export type DismissalType =
  | 'BOWLED'
  | 'CAUGHT'
  | 'LBW'
  | 'RUN_OUT'
  | 'STUMPED'
  | 'HIT_WICKET'
  | 'OBSTRUCTING'
  | 'HIT_TWICE'
  | 'TIMED_OUT';

export type InningsStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'ALL_OUT'
  | 'OVERS_COMPLETED'
  | 'TARGET_CHASED';

export interface PlayerRef {
  id: string;
  fullName: string;
  battingOrder: number;
  battingRole: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WK_BATTER';
}

export interface InningsState {
  inningsId: string;
  inningsNumber: 1 | 2;
  oversPerInnings: number;
  targetRuns: number | null;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extrasWide: number;
  extrasNoBall: number;
  extrasBye: number;
  extrasLegBye: number;
  extrasPenalty: number;
  strikerId: string;
  nonStrikerId: string;
  currentBowlerId: string;
  previousBowlerId: string | null;
  nextBatterPos: number;
  isFreeHit: boolean;
  status: InningsStatus;
  /** Number of deliveries (including illegal) recorded in the current over so far */
  ballsInCurrentOver: number;
  /** Runs conceded by current bowler in the current over (for maiden detection) */
  runsInCurrentOverForBowler: number;
}

export interface DeliveryInput {
  idempotencyKey: string;
  runsBat: number;
  extraType: ExtraType;
  /** Additional extra runs beyond standard (e.g. 0 for single wide, 4 for wide+4, 1 for 1 bye, 5 for penalty) */
  runsExtra: number;
  isWicket: boolean;
  dismissalType?: DismissalType | null;
  dismissedEnd?: 'STRIKER' | 'NON_STRIKER';
  /** Number of physical runs completed before a run-out (used for end swap) */
  crossedOnRunOut?: boolean;
  fielderId?: string | null;
}

export interface DeliveryOutcome {
  nextState: InningsState;
  delivery: {
    idempotencyKey: string;
    overNumber: number;
    ballInOver: number;
    legalBallAfter: number;
    isLegal: boolean;
    batterId: string;
    nonStrikerId: string;
    bowlerId: string;
    runsBat: number;
    extraType: ExtraType;
    runsExtra: number;
    totalRuns: number;
    isWicket: boolean;
    dismissalType: DismissalType | null;
    dismissedPlayerId: string | null;
    fielderId: string | null;
    scoreAfter: number;
    wicketsAfter: number;
    freeHitTriggered: boolean;
    wasFreeHit: boolean;
  };
  battingDelta: {
    playerId: string;
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
  };
  dismissalDelta: {
    playerId: string;
    dismissalText: string;
  } | null;
  incomingBatter: PlayerRef | null;
  bowlingDelta: {
    playerId: string;
    legalBalls: number;
    runsConceded: number;
    wickets: number;
    wides: number;
    noBalls: number;
    maidens: number;
  };
  overCompleted: boolean;
  completedOverNumber: number | null;
  inningsEnded: boolean;
  nextBowlerId: string | null;
}

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}
