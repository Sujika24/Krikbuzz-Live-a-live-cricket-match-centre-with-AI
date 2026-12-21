import { pool, withTransaction } from '../db/pool.js';
import { eventBus } from '../realtime/eventBus.js';

const RATE_WINDOW_MS = 10_000;
const RATE_MAX_MESSAGES = 6;
const userTimestamps = new Map<string, number[]>();

const TIER1_BLOCKED_PATTERNS: RegExp[] = [
  /\b(fuck|shit|bitch|asshole|slur|bastard)\b/i,
  /(https?:\/\/\S+|www\.\S+)/i,
  /(.)\1{9,}/i, // spammy character floods
];

export interface ChatMessageDto {
  id: string;
  matchId: string;
  chatSeq: number;
  userId: string;
  username: string;
  body: string;
  moderationStatus: 'PENDING' | 'APPROVED' | 'FLAGGED' | 'REJECTED';
  createdAt: string;
}

export class ChatError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
  }
}

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const prev = (userTimestamps.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (prev.length >= RATE_MAX_MESSAGES) return false;
  prev.push(now);
  userTimestamps.set(userId, prev);
  return true;
}

export function runTier1Moderation(body: string): { allowed: boolean; reason?: string } {
  const trimmed = body.trim();
  if (trimmed.length < 1 || trimmed.length > 400) {
    return { allowed: false, reason: 'Message must be between 1 and 400 characters.' };
  }
  for (const rx of TIER1_BLOCKED_PATTERNS) {
    if (rx.test(trimmed)) {
      return { allowed: false, reason: 'Blocked by automated profanity/spam filter.' };
    }
  }
  return { allowed: true };
}

/**
 * Optimistic-safe chat write:
 * - Tier-1 synchronous check blocks obvious profanity/links/spam instantly (< 2ms).
 * - Clean messages persist with APPROVED status and broadcast on chat_seq immediately.
 * - Tier-2 async LLM classifier runs afterward and emits chat.moderated retraction if toxic.
 */
export async function postChatMessage(params: {
  matchId: string;
  userId: string;
  username: string;
  clientMsgId: string;
  body: string;
}): Promise<{ message: ChatMessageDto; duplicate: boolean }> {
  const cleanBody = params.body.trim();
  const tier1 = runTier1Moderation(cleanBody);
  if (!tier1.allowed) {
    throw new ChatError('MODERATION_BLOCKED', tier1.reason ?? 'Message blocked.', 400);
  }

  if (!checkRateLimit(params.userId)) {
    throw new ChatError('RATE_LIMITED', 'Slow down — max 6 messages every 10 seconds.', 429);
  }

  const out = await withTransaction(async (client) => {
    const existing = await client.query<{
      id: string;
      chat_seq: string;
      moderation_status: ChatMessageDto['moderationStatus'];
      created_at: Date;
      body: string;
    }>(
      `SELECT id, chat_seq, moderation_status, created_at, body
       FROM chat_messages WHERE user_id = $1 AND client_msg_id = $2`,
      [params.userId, params.clientMsgId]
    );
    if ((existing.rowCount ?? 0) > 0) {
      const r = existing.rows[0];
      return {
        duplicate: true,
        message: {
          id: r.id,
          matchId: params.matchId,
          chatSeq: Number(r.chat_seq),
          userId: params.userId,
          username: params.username,
          body: r.body,
          moderationStatus: r.moderation_status,
          createdAt: r.created_at.toISOString(),
        },
      };
    }

    const seqRes = await client.query<{ last_chat_seq: string }>(
      `UPDATE matches SET last_chat_seq = last_chat_seq + 1
       WHERE id = $1 RETURNING last_chat_seq`,
      [params.matchId]
    );
    if (seqRes.rowCount === 0) {
      throw new ChatError('MATCH_NOT_FOUND', 'Match not found', 404);
    }
    const chatSeq = Number(seqRes.rows[0].last_chat_seq);

    const ins = await client.query<{ id: string; created_at: Date }>(
      `INSERT INTO chat_messages (
         match_id, chat_seq, user_id, client_msg_id, body, moderation_status
       ) VALUES ($1, $2, $3, $4, $5, 'APPROVED')
       RETURNING id, created_at`,
      [params.matchId, chatSeq, params.userId, params.clientMsgId, cleanBody]
    );

    return {
      duplicate: false,
      message: {
        id: ins.rows[0].id,
        matchId: params.matchId,
        chatSeq,
        userId: params.userId,
        username: params.username,
        body: cleanBody,
        moderationStatus: 'APPROVED' as const,
        createdAt: ins.rows[0].created_at.toISOString(),
      },
    };
  });

  if (!out.duplicate) {
    eventBus.emitChatEvent({
      matchId: params.matchId,
      chatSeq: out.message.chatSeq,
      kind: 'message',
      payload: out.message as unknown as Record<string, unknown>,
      ts: out.message.createdAt,
    });
  }

  return out;
}

export async function retractChatMessage(
  matchId: string,
  messageId: string,
  status: 'FLAGGED' | 'REJECTED',
  reason: string
): Promise<void> {
  const res = await pool.query<{ chat_seq: string }>(
    `UPDATE chat_messages
     SET moderation_status = $2, moderation_reason = $3
     WHERE id = $1 AND match_id = $4
     RETURNING chat_seq`,
    [messageId, status, reason.slice(0, 120), matchId]
  );

  if ((res.rowCount ?? 0) > 0) {
    eventBus.emitChatEvent({
      matchId,
      chatSeq: Number(res.rows[0].chat_seq),
      kind: 'moderated',
      payload: {
        messageId,
        status,
        reason,
      },
      ts: new Date().toISOString(),
    });
  }
}

export async function getRecentChatMessages(
  matchId: string,
  sinceSeq?: number,
  limit = 50
): Promise<ChatMessageDto[]> {
  if (sinceSeq !== undefined && sinceSeq > 0) {
    const res = await pool.query<{
      id: string;
      match_id: string;
      chat_seq: string;
      user_id: string;
      username: string;
      body: string;
      moderation_status: ChatMessageDto['moderationStatus'];
      created_at: Date;
    }>(
      `SELECT c.id, c.match_id, c.chat_seq, c.user_id, u.username, c.body, c.moderation_status, c.created_at
       FROM chat_messages c
       JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1 AND c.chat_seq > $2 AND c.moderation_status = 'APPROVED'
       ORDER BY c.chat_seq ASC
       LIMIT $3`,
      [matchId, sinceSeq, limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      chatSeq: Number(r.chat_seq),
      userId: r.user_id,
      username: r.username,
      body: r.body,
      moderationStatus: r.moderation_status,
      createdAt: r.created_at.toISOString(),
    }));
  }

  const res = await pool.query<{
    id: string;
    match_id: string;
    chat_seq: string;
    user_id: string;
    username: string;
    body: string;
    moderation_status: ChatMessageDto['moderationStatus'];
    created_at: Date;
  }>(
    `SELECT c.id, c.match_id, c.chat_seq, c.user_id, u.username, c.body, c.moderation_status, c.created_at
     FROM chat_messages c
     JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 AND c.moderation_status = 'APPROVED'
     ORDER BY c.chat_seq DESC
     LIMIT $2`,
    [matchId, limit]
  );

  return res.rows.reverse().map((r) => ({
    id: r.id,
    matchId: r.match_id,
    chatSeq: Number(r.chat_seq),
    userId: r.user_id,
    username: r.username,
    body: r.body,
    moderationStatus: r.moderation_status,
    createdAt: r.created_at.toISOString(),
  }));
}
