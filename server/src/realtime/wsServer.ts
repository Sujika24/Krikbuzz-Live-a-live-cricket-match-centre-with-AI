import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../config/env.js';
import { eventBus, type RealtimeChatEvent, type RealtimeMatchEvent } from './eventBus.js';
import {
  getBallsSince,
  getDeltaEvents,
  getMatchSnapshot,
  publicMatchId,
  resolveMatchId,
} from '../services/matchService.js';
import { getRecentChatMessages } from '../services/chatService.js';

const SLOW_CONSUMER_BUFFER_BYTES = 1_048_576; // 1 MB

interface ClientMeta {
  isAlive: boolean;
  lastPongAt: number;
  rooms: Set<string>;
  /** Contract replay-before-live tracking per match room */
  replaying: boolean;
  lastBallSeqSent: number;
  pendingLiveBalls: Array<Record<string, unknown>>;
}

interface IncomingWsMessage {
  type: 'room.subscribe' | 'room.unsubscribe' | 'sync.request' | 'chat.sync' | 'ping';
  matchId?: string;
  lastMatchSeq?: number;
  lastChatSeq?: number;
  fromMatchSeq?: number;
  fromChatSeq?: number;
  clientTs?: number;
}

function buildBallContractFrame(ev: RealtimeMatchEvent): Record<string, unknown> | null {
  if (ev.eventType !== 'DELIVERY_RECORDED') return null;
  const d = (ev.payload as { delivery?: Record<string, unknown> }).delivery;
  if (!d) return null;
  return {
    type: 'ball',
    seq: ev.seq,
    id: d.id,
    matchId: publicMatchId(ev.matchId),
    innings: d.inningsNumber,
    over: Number(d.overNumber ?? 0) + 1,
    overDisplay: d.overDisplay,
    ballInOver: d.ballInOver,
    isLegal: d.isLegal,
    batter: d.batterName,
    bowler: d.bowlerName,
    runs: d.totalRuns,
    runsBat: d.runsBat,
    runsExtra: d.runsExtra,
    extraType: d.extraType,
    isWicket: d.isWicket,
    dismissalType: d.dismissalType ?? null,
    score: `${d.scoreAfter}/${d.wicketsAfter}`,
    scoreAfter: d.scoreAfter,
    wicketsAfter: d.wicketsAfter,
    shortTag: d.shortTag,
    commentary: d.commentary,
    createdAt: d.createdAt,
  };
}

export function attachWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map<string, Set<WebSocket>>();
  const meta = new WeakMap<WebSocket, ClientMeta>();

  function safeSend(ws: WebSocket, payload: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > SLOW_CONSUMER_BUFFER_BYTES) {
      ws.close(1013, 'Slow consumer - reconnect to resync');
      return;
    }
    ws.send(JSON.stringify(payload));
  }

  function joinRoom(ws: WebSocket, resolvedMatchId: string): void {
    let set = rooms.get(resolvedMatchId);
    if (!set) {
      set = new Set();
      rooms.set(resolvedMatchId, set);
    }
    set.add(ws);
    meta.get(ws)?.rooms.add(resolvedMatchId);
  }

  function leaveRoom(ws: WebSocket, resolvedMatchId: string): void {
    const set = rooms.get(resolvedMatchId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) rooms.delete(resolvedMatchId);
    }
    meta.get(ws)?.rooms.delete(resolvedMatchId);
  }

  function cleanupClient(ws: WebSocket): void {
    const m = meta.get(ws);
    if (!m) return;
    for (const roomId of m.rooms) {
      leaveRoom(ws, roomId);
    }
  }

  async function sendCatchUp(ws: WebSocket, resolvedMatchId: string, lastMatchSeq?: number) {
    if (lastMatchSeq === undefined || lastMatchSeq <= 0) {
      const snap = await getMatchSnapshot(resolvedMatchId);
      if (!snap) {
        safeSend(ws, {
          type: 'error',
          code: 'MATCH_NOT_FOUND',
          message: 'Match not found',
          retryable: false,
        });
        return;
      }
      safeSend(ws, {
        type: 'sync.snapshot',
        matchId: publicMatchId(resolvedMatchId),
        seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
        ts: new Date().toISOString(),
        payload: snap,
      });
      return;
    }

    const { events, truncated } = await getDeltaEvents(
      resolvedMatchId,
      lastMatchSeq + 1,
      env.MAX_REPLAY_EVENTS
    );

    if (truncated) {
      const snap = await getMatchSnapshot(resolvedMatchId);
      if (snap) {
        safeSend(ws, {
          type: 'sync.snapshot',
          matchId: publicMatchId(resolvedMatchId),
          seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
          ts: new Date().toISOString(),
          payload: snap,
        });
      }
      return;
    }

    if (events.length === 0) {
      const snap = await getMatchSnapshot(resolvedMatchId);
      const serverSeq = snap ? (snap as { lastMatchSeq: number }).lastMatchSeq : 0;
      if (lastMatchSeq > serverSeq && snap) {
        safeSend(ws, {
          type: 'sync.snapshot',
          matchId: publicMatchId(resolvedMatchId),
          seq: serverSeq,
          ts: new Date().toISOString(),
          payload: snap,
        });
        return;
      }
    }

    safeSend(ws, {
      type: 'sync.delta',
      matchId: publicMatchId(resolvedMatchId),
      ts: new Date().toISOString(),
      payload: {
        fromSeq: lastMatchSeq + 1,
        toSeq: events.length > 0 ? events[events.length - 1].seq : lastMatchSeq,
        events,
      },
    });
  }

  wss.on('connection', async (ws, req) => {
    const clientMeta: ClientMeta = {
      isAlive: true,
      lastPongAt: Date.now(),
      rooms: new Set(),
      replaying: false,
      lastBallSeqSent: 0,
      pendingLiveBalls: [],
    };
    meta.set(ws, clientMeta);

    ws.on('pong', () => {
      clientMeta.isAlive = true;
      clientMeta.lastPongAt = Date.now();
    });

    // Contract support: /ws?matchId=<id>&since=<seq>
    try {
      const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
      const rawMatchId = url.searchParams.get('matchId');
      const sinceParam = url.searchParams.get('since');

      if (rawMatchId) {
        const resolved = resolveMatchId(rawMatchId);
        const sinceSeq = sinceParam !== null ? Math.max(0, Number(sinceParam) || 0) : null;

        joinRoom(ws, resolved);

        if (sinceSeq !== null) {
          // Buffer any live balls arriving during DB replay so missed balls arrive FIRST, in order!
          clientMeta.replaying = true;
          clientMeta.lastBallSeqSent = sinceSeq;

          const missedBalls = await getBallsSince(resolved, sinceSeq, 1000);
          for (const ball of missedBalls) {
            if (ball.seq > clientMeta.lastBallSeqSent) {
              safeSend(ws, ball);
              clientMeta.lastBallSeqSent = ball.seq;
            }
          }

          // Flush buffered live balls strictly after missed ones (deduped)
          clientMeta.pendingLiveBalls.sort(
            (a, b) => Number(a.seq) - Number(b.seq)
          );
          for (const liveBall of clientMeta.pendingLiveBalls) {
            const seq = Number(liveBall.seq);
            if (seq > clientMeta.lastBallSeqSent) {
              safeSend(ws, liveBall);
              clientMeta.lastBallSeqSent = seq;
            }
          }
          clientMeta.pendingLiveBalls = [];
          clientMeta.replaying = false;
        }
      }
    } catch (err) {
      console.error('[ws] Query replay error:', err);
      clientMeta.replaying = false;
      clientMeta.pendingLiveBalls = [];
    }

    ws.on('message', async (raw) => {
      let msg: IncomingWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as IncomingWsMessage;
      } catch {
        safeSend(ws, {
          type: 'error',
          code: 'BAD_JSON',
          message: 'Invalid JSON payload',
          retryable: false,
        });
        return;
      }

      try {
        switch (msg.type) {
          case 'ping':
            safeSend(ws, { type: 'pong', clientTs: msg.clientTs, serverTs: Date.now() });
            break;

          case 'room.subscribe': {
            if (!msg.matchId) return;
            const resolved = resolveMatchId(msg.matchId);
            joinRoom(ws, resolved);
            await sendCatchUp(ws, resolved, msg.lastMatchSeq);
            if (msg.lastChatSeq !== undefined && msg.lastChatSeq >= 0) {
              const missedChat = await getRecentChatMessages(resolved, msg.lastChatSeq, 50);
              for (const chat of missedChat) {
                safeSend(ws, {
                  type: 'chat.message',
                  matchId: publicMatchId(resolved),
                  seq: chat.chatSeq,
                  ts: chat.createdAt,
                  payload: chat,
                });
              }
            }
            const viewerCount = rooms.get(resolved)?.size ?? 1;
            const roomSet = rooms.get(resolved);
            if (roomSet) {
              for (const client of roomSet) {
                safeSend(client, {
                  type: 'presence',
                  matchId: publicMatchId(resolved),
                  payload: { viewers: viewerCount },
                });
              }
            }
            break;
          }

          case 'room.unsubscribe': {
            if (!msg.matchId) return;
            leaveRoom(ws, resolveMatchId(msg.matchId));
            break;
          }

          case 'sync.request': {
            if (!msg.matchId || typeof msg.fromMatchSeq !== 'number') return;
            await sendCatchUp(ws, resolveMatchId(msg.matchId), msg.fromMatchSeq - 1);
            break;
          }

          case 'chat.sync': {
            if (!msg.matchId || typeof msg.fromChatSeq !== 'number') return;
            const resolved = resolveMatchId(msg.matchId);
            const missed = await getRecentChatMessages(resolved, msg.fromChatSeq - 1, 50);
            for (const chat of missed) {
              safeSend(ws, {
                type: 'chat.message',
                matchId: publicMatchId(resolved),
                seq: chat.chatSeq,
                ts: chat.createdAt,
                payload: chat,
              });
            }
            break;
          }
        }
      } catch (err) {
        console.error('[ws] Handler error:', err);
        safeSend(ws, {
          type: 'error',
          code: 'SERVER_ERROR',
          message: 'Failed to process WebSocket command',
          retryable: true,
        });
      }
    });

    ws.on('close', () => {
      const affected = [...clientMeta.rooms];
      cleanupClient(ws);
      for (const roomId of affected) {
        const set = rooms.get(roomId);
        if (set) {
          for (const client of set) {
            safeSend(client, {
              type: 'presence',
              matchId: publicMatchId(roomId),
              payload: { viewers: set.size },
            });
          }
        }
      }
    });
  });

  // Subscribe to EventBus and fan out strictly committed events
  const unsubMatch = eventBus.onMatchEvent((ev: RealtimeMatchEvent) => {
    const set = rooms.get(ev.matchId);
    if (!set || set.size === 0) return;

    if (ev.eventType === 'MATCH_RESET') {
      getMatchSnapshot(ev.matchId)
        .then((snap) => {
          if (!snap) return;
          for (const client of set) {
            const cm = meta.get(client);
            if (cm) cm.lastBallSeqSent = 0;
            safeSend(client, {
              type: 'sync.snapshot',
              matchId: publicMatchId(ev.matchId),
              seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
              ts: new Date().toISOString(),
              payload: snap,
            });
          }
        })
        .catch((err) => console.error('[ws] Reset snapshot broadcast failed:', err));
      return;
    }

    const ballFrame = buildBallContractFrame(ev);
    const eventEnvelope = {
      type: 'match.event',
      matchId: publicMatchId(ev.matchId),
      seq: ev.seq,
      eventId: ev.eventId,
      ts: ev.ts,
      payload: {
        eventType: ev.eventType,
        data: ev.payload,
      },
    };

    for (const client of set) {
      const cm = meta.get(client);
      if (ballFrame) {
        if (cm?.replaying) {
          cm.pendingLiveBalls.push(ballFrame);
        } else {
          if (cm && ev.seq > cm.lastBallSeqSent) {
            cm.lastBallSeqSent = ev.seq;
          }
          safeSend(client, ballFrame);
        }
      }
      safeSend(client, eventEnvelope);
    }
  });

  const unsubChat = eventBus.onChatEvent((ev: RealtimeChatEvent) => {
    const set = rooms.get(ev.matchId);
    if (!set || set.size === 0) return;

    const envelope = {
      type: ev.kind === 'message' ? 'chat.message' : 'chat.moderated',
      matchId: publicMatchId(ev.matchId),
      seq: ev.chatSeq,
      ts: ev.ts,
      payload: ev.payload,
    };
    for (const client of set) {
      safeSend(client, envelope);
    }
  });

  const heartbeat = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      const m = meta.get(ws);
      if (!m) continue;
      if (!m.isAlive && now - m.lastPongAt > env.WS_HEARTBEAT_TIMEOUT_MS) {
        ws.terminate();
        continue;
      }
      m.isAlive = false;
      ws.ping();
    }
  }, env.WS_HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeat);
    unsubMatch();
    unsubChat();
  });

  return {
    wss,
    getViewerCount: (matchId: string) => rooms.get(resolveMatchId(matchId))?.size ?? 0,
  };
}
