import type {
  AssistantReply,
  AuthUser,
  ChatMessageItem,
  LeaderboardEntry,
  MatchSnapshot,
  PredictionItem,
} from '../types';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export function getStoredAuth(): { token: string | null; user: AuthUser | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    return { token, user: rawUser ? (JSON.parse(rawUser) as AuthUser) : null };
  } catch {
    return { token: null, user: null };
  }
}

export function saveAuth(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuth(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = getStoredAuth();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...init, headers });
  const data = (await res.json()) as T & { message?: string };
  if (!res.ok) {
    throw new Error(data.message ?? `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  listMatches: () =>
    apiFetch<{ matches: Array<{ id: string; title: string; status: string }> }>('/api/matches'),

  getSnapshot: (matchId: string) =>
    apiFetch<MatchSnapshot>(`/api/matches/${matchId}/snapshot`),

  getLeaderboard: (matchId: string) =>
    apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${matchId}/leaderboard`),

  getMyPredictions: (matchId: string) =>
    apiFetch<{ predictions: PredictionItem[] }>(`/api/matches/${matchId}/predictions/me`),

  submitPrediction: (
    matchId: string,
    payload: {
      targetOver: number;
      predictionType: 'RUNS_BUCKET' | 'WICKET_IN_OVER' | 'BOUNDARY_IN_OVER';
      predictedValue: string;
    }
  ) =>
    apiFetch<{ prediction: PredictionItem }>(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getChatHistory: (matchId: string) =>
    apiFetch<{ messages: ChatMessageItem[] }>(`/api/matches/${matchId}/chat`),

  sendChat: (matchId: string, body: string, clientMsgId: string) =>
    apiFetch<{ message: ChatMessageItem; duplicate: boolean }>(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ body, clientMsgId }),
    }),

  askAssistant: (matchId: string, question: string) =>
    apiFetch<AssistantReply>(`/api/matches/${matchId}/assistant`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  login: (email: string, password: string) =>
    apiFetch<{ user: AuthUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (username: string, email: string, password: string) =>
    apiFetch<{ user: AuthUser; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, email, password }),
    }),

  simulatorAction: (
    matchId: string,
    action: 'start' | 'pause' | 'step' | 'reset',
    intervalMs?: number
  ) =>
    apiFetch<{ running: boolean; intervalMs: number }>(
      `/api/admin/matches/${matchId}/simulator/${action}`,
      {
        method: 'POST',
        body: JSON.stringify(intervalMs ? { intervalMs } : {}),
      }
    ),
};
