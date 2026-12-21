import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { env } from '../config/env.js';
import { eventBus, type RealtimeChatEvent, type RealtimeMatchEvent } from './eventBus.js';
import { getDeltaEvents, getMatchSnapshot } from '../services/matchService.js';
import { getRecentChatMessages } from '../services/chatService.js';

const SLOW_CONSUMER_BUFFER_BYTES = 1_048_576; // 1 MB

interface ClientMeta {
  isAlive: boolean;
  lastPongAt: number;
  rooms: Set<string>;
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

export function attachWebSocketServer(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const rooms = new Map<string, Set<WebSocket>>();
  const meta = new WeakMap<WebSocket, ClientMeta>();

  function safeSend(ws: WebSocket, payload: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > SLOW_CONSUMER_BUFFER_BYTES) {
      // Drop slow consumer cleanly; client reconnects & recovers via seq replay
      ws.close(1013, 'Slow consumer - reconnect to resync');
      return;
    }
    ws.send(JSON.stringify(payload));
  }

  function joinRoom(ws: WebSocket, matchId: string): void {
    let set = rooms.get(matchId);
    if (!set) {
      set = new Set();
      rooms.set(matchId, set);
    }
    set.add(ws);
    meta.get(ws)?.rooms.add(matchId);
  }

  function leaveRoom(ws: WebSocket, matchId: string): void {
    const set = rooms.get(matchId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) rooms.delete(matchId);
    }
    meta.get(ws)?.rooms.delete(matchId);
  }

  function cleanupClient(ws: WebSocket): void {
    const m = meta.get(ws);
    if (!m) return;
    for (const roomId of m.rooms) {
      leaveRoom(ws, roomId);
    }
  }

  async function sendCatchUp(ws: WebSocket, matchId: string, lastMatchSeq?: number) {
    if (lastMatchSeq === undefined || lastMatchSeq <= 0) {
      const snap = await getMatchSnapshot(matchId);
      if (!snap) {
        safeSend(ws, { type: 'error', code: 'MATCH_NOT_FOUND', message: 'Match not found', retryable: false });
        return;
      }
      safeSend(ws, {
        type: 'sync.snapshot',
        matchId,
        seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
        ts: new Date().toISOString(),
        payload: snap,
      });
      return;
    }

    const { events, truncated } = await getDeltaEvents(
      matchId,
      lastMatchSeq + 1,
      env.MAX_REPLAY_EVENTS
    );

    if (truncated) {
      const snap = await getMatchSnapshot(matchId);
      if (snap) {
        safeSend(ws, {
          type: 'sync.snapshot',
          matchId,
          seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
          ts: new Date().toISOString(),
          payload: snap,
        });
      }
      return;
    }

    // If client claims a seq ahead of server (e.g. after MATCH_RESET), send fresh snapshot
    if (events.length === 0) {
      const snap = await getMatchSnapshot(matchId);
      const serverSeq = snap ? (snap as { lastMatchSeq: number }).lastMatchSeq : 0;
      if (lastMatchSeq > serverSeq && snap) {
        safeSend(ws, {
          type: 'sync.snapshot',
          matchId,
          seq: serverSeq,
          ts: new Date().toISOString(),
          payload: snap,
        });
        return;
      }
    }

    safeSend(ws, {
      type: 'sync.delta',
      matchId,
      ts: new Date().toISOString(),
      payload: {
        fromSeq: lastMatchSeq + 1,
        toSeq: events.length > 0 ? events[events.length - 1].seq : lastMatchSeq,
        events,
      },
    });
  }

  wss.on('connection', (ws) => {
    meta.set(ws, { isAlive: true, lastPongAt: Date.now(), rooms: new Set() });

    ws.on('pong', () => {
      const m = meta.get(ws);
      if (m) {
        m.isAlive = true;
        m.lastPongAt = Date.now();
      }
    });

    ws.on('message', async (raw) => {
      let msg: IncomingWsMessage;
      try {
        msg = JSON.parse(raw.toString()) as IncomingWsMessage;
      } catch {
        safeSend(ws, { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON payload', retryable: false });
        return;
      }

      try {
        switch (msg.type) {
          case 'ping':
            safeSend(ws, { type: 'pong', clientTs: msg.clientTs, serverTs: Date.now() });
            break;

          case 'room.subscribe': {
            if (!msg.matchId) return;
            joinRoom(ws, msg.matchId);
            await sendCatchUp(ws, msg.matchId, msg.lastMatchSeq);
            if (msg.lastChatSeq !== undefined && msg.lastChatSeq >= 0) {
              const missedChat = await getRecentChatMessages(msg.matchId, msg.lastChatSeq, 50);
              for (const chat of missedChat) {
                safeSend(ws, {
                  type: 'chat.message',
                  matchId: msg.matchId,
                  seq: chat.chatSeq,
                  ts: chat.createdAt,
                  payload: chat,
                });
              }
            }
            // Broadcast presence count
            const viewerCount = rooms.get(msg.matchId)?.size ?? 1;
            const roomSet = rooms.get(msg.matchId);
            if (roomSet) {
              for (const client of roomSet) {
                safeSend(client, {
                  type: 'presence',
                  matchId: msg.matchId,
                  payload: { viewers: viewerCount },
                });
              }
            }
            break;
          }

          case 'room.unsubscribe': {
            if (!msg.matchId) return;
            leaveRoom(ws, msg.matchId);
            break;
          }

          case 'sync.request': {
            if (!msg.matchId || typeof msg.fromMatchSeq !== 'number') return;
            await sendCatchUp(ws, msg.matchId, msg.fromMatchSeq - 1);
            break;
          }

          case 'chat.sync': {
            if (!msg.matchId || typeof msg.fromChatSeq !== 'number') return;
            const missed = await getRecentChatMessages(msg.matchId, msg.fromChatSeq - 1, 50);
            for (const chat of missed) {
              safeSend(ws, {
                type: 'chat.message',
                matchId: msg.matchId,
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
      const m = meta.get(ws);
      const affected = m ? [...m.rooms] : [];
      cleanupClient(ws);
      for (const roomId of affected) {
        const set = rooms.get(roomId);
        if (set) {
          for (const client of set) {
            safeSend(client, {
              type: 'presence',
              matchId: roomId,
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

    // On MATCH_RESET, push fresh snapshot directly so every client resets cleanly
    if (ev.eventType === 'MATCH_RESET') {
      getMatchSnapshot(ev.matchId)
        .then((snap) => {
          if (!snap) return;
          for (const client of set) {
            safeSend(client, {
              type: 'sync.snapshot',
              matchId: ev.matchId,
              seq: (snap as { lastMatchSeq: number }).lastMatchSeq,
              ts: new Date().toISOString(),
              payload: snap,
            });
          }
        })
        .catch((err) => console.error('[ws] Reset snapshot broadcast failed:', err));
      return;
    }

    const envelope = {
      type: 'match.event',
      matchId: ev.matchId,
      seq: ev.seq,
      eventId: ev.eventId,
      ts: ev.ts,
      payload: {
        eventType: ev.eventType,
        data: ev.payload,
      },
    };
    for (const client of set) {
      safeSend(client, envelope);
    }
  });

  const unsubChat = eventBus.onChatEvent((ev: RealtimeChatEvent) => {
    const set = rooms.get(ev.matchId);
    if (!set || set.size === 0) return;

    const envelope = {
      type: ev.kind === 'message' ? 'chat.message' : 'chat.moderated',
      matchId: ev.matchId,
      seq: ev.chatSeq,
      ts: ev.ts,
      payload: ev.payload,
    };
    for (const client of set) {
      safeSend(client, envelope);
    }
  });

  // Heartbeat loop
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
    getViewerCount: (matchId: string) => rooms.get(matchId)?.size ?? 0,
  };
}
