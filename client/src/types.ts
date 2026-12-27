export interface TeamInfo {
  id: string;
  name: string;
  code: string;
  color: string;
}

export interface InningsSummary {
  id: string;
  inningsNumber: number;
  battingTeamId: string;
  battingTeamName: string;
  battingTeamCode: string;
  battingTeamColor: string;
  bowlingTeamId: string;
  bowlingTeamName: string;
  bowlingTeamCode: string;
  targetRuns: number | null;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overDisplay: string;
  extras: {
    wide: number;
    noBall: number;
    bye: number;
    legBye: number;
    penalty: number;
    total: number;
  };
  strikerId: string | null;
  strikerName: string | null;
  nonStrikerId: string | null;
  nonStrikerName: string | null;
  currentBowlerId: string | null;
  currentBowlerName: string | null;
  isFreeHit: boolean;
  status: string;
}

export interface BattingRow {
  playerId: string;
  fullName: string;
  battingPosition: number;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  status: string;
  dismissalText: string | null;
}

export interface BowlingRow {
  playerId: string;
  fullName: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  maidens: number;
  economy: number;
}

export interface DeliveryItem {
  id: string;
  inningsId: string;
  inningsNumber: number;
  matchSeq: number;
  overNumber: number;
  ballInOver: number;
  overDisplay: string;
  legalBallAfter: number;
  isLegal: boolean;
  shortTag: string;
  batterId: string;
  batterName: string;
  bowlerId: string;
  bowlerName: string;
  runsBat: number;
  extraType: string;
  runsExtra: number;
  totalRuns: number;
  isWicket: boolean;
  dismissalType: string | null;
  scoreAfter: number;
  wicketsAfter: number;
  commentary: string;
  commentarySource: 'fallback' | 'ai';
  commentaryVersion: number;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  totalPoints: number;
  correctCount: number;
  totalPredictions: number;
  accuracyPct: number;
  currentStreak: number;
}

export interface PredictionItem {
  id: string;
  matchId: string;
  inningsId: string;
  targetOver: number;
  predictionType: 'RUNS_BUCKET' | 'WICKET_IN_OVER' | 'BOUNDARY_IN_OVER';
  predictedValue: string;
  status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
  pointsAwarded: number;
  submittedAt: string;
  resolvedAt: string | null;
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  chatSeq: number;
  userId: string;
  username: string;
  body: string;
  moderationStatus: 'PENDING' | 'APPROVED' | 'FLAGGED' | 'REJECTED';
  moderationReason?: string;
  createdAt: string;
}

export interface MatchSnapshot {
  lastMatchSeq: number;
  lastChatSeq: number;
  match: {
    id: string;
    title: string;
    venue: string;
    format: string;
    oversPerInnings: number;
    status: string;
    resultText: string | null;
    tossWinnerId: string | null;
    tossDecision: string | null;
    teamA: TeamInfo;
    teamB: TeamInfo;
  };
  innings: InningsSummary[];
  currentInnings: InningsSummary | null;
  battingScorecard: BattingRow[];
  bowlingScorecard: BowlingRow[];
  recentDeliveries: DeliveryItem[];
  leaderboard: LeaderboardEntry[];
  simulator?: { running: boolean; intervalMs: number };
}

export interface AuthUser {
  id: string;
  name?: string;
  username: string;
  email?: string;
  role: 'fan' | 'admin';
}

export interface AssistantReply {
  answer: string;
  asOfMatchSeq: number;
  overDisplay: string;
  toolsInvoked: string[];
  verificationStatus: 'VERIFIED' | 'REFUSED_OUT_OF_SCOPE' | 'FALLBACK_NUMERIC_MISMATCH';
}

export type WsConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'paused';
