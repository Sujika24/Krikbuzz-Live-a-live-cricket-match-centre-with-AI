import type { ChatMessageItem, MatchSnapshot, WsConnectionState } from '../types';

export interface IncomingMatchEvent {
  seq: number;
  eventId: string;
  eventType: string;
  data: Record<string, unknown>;
  ts: string;
}

interface SocketCallbacks {
  onStateChange: (state: WsConnectionState) => void;
  onSnapshot: (snapshot: MatchSnapshot, seq: number) => void;
  onOrderedEvent: (event: IncomingMatchEvent) => void;
  onChatMessage: (msg: ChatMessageItem) => void;
  onChatModerated: (update: { messageId: string; status: 'FLAGGED' | 'REJECTED'; reason: string }) => void;
  onPresence: (viewers: number) => void;
  onSyncNotice: (notice: string | null) => void;
}

/**
 * Sequence-numbered WebSocket client with:
 * - Strict deduplication (drop seq <= lastAppliedSeq)
 * - Gap detection & buffering (hold seq > lastAppliedSeq + 1, request delta)
 * - Automatic full-snapshot fallback on huge gaps
 * - Exponential backoff with full jitter on disconnect
 * - Manual disconnect/reconnect demo hook to showcase zero missed deliveries
 */
export class MatchWebSocketClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private attempt = 0;
  private lastAppliedSeq = 0;
  private lastChatSeq = 0;
  private buffer = new Map<number, IncomingMatchEvent>();
  private syncInFlight = false;
  private paused = false;
  private destroyed = false;

  constructor(
    private readonly matchId: string,
    private readonly callbacks: SocketCallbacks
  ) {}

  setInitialWatermarks(matchSeq: number, chatSeq: number): void {
    this.lastAppliedSeq = Math.max(this.lastAppliedSeq, matchSeq);
    this.lastChatSeq = Math.max(this.lastChatSeq, chatSeq);
  }

  getLastAppliedSeq(): number {
    return this.lastAppliedSeq;
  }

  connect(): void {
    if (this.destroyed) return;
    this.paused = false;
    this.callbacks.onStateChange(this.attempt === 0 ? 'connecting' : 'reconnecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.syncInFlight = false;
      this.callbacks.onStateChange('connected');
      ws.send(
        JSON.stringify({
          type: 'room.subscribe',
          matchId: this.matchId,
          lastMatchSeq: this.lastAppliedSeq,
          lastChatSeq: this.lastChatSeq,
        })
      );
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data as string) as Record<string, unknown>;
        this.handleMessage(msg);
      } catch (err) {
        console.error('[ws] Bad frame:', err);
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.destroyed || this.paused) return;
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles retry scheduling
    };
  }

  /** Simulates a temporary network drop so users can test sequence-numbered catch-up */
  simulateDisconnect(): void {
    this.paused = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
    this.callbacks.onStateChange('paused');
  }

  destroy(): void {
    this.destroyed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
    }
    this.ws?.close();
    this.ws = null;
  }

  private scheduleReconnect(): void {
    this.callbacks.onStateChange('reconnecting');
    const maxDelay = 10_000;
    const baseDelay = Math.min(maxDelay, 250 * 2 ** this.attempt);
    const jittered = Math.floor(Math.random() * baseDelay);
    this.attempt += 1;

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, Math.max(200, jittered));
  }

  private handleMessage(msg: Record<string, unknown>): void {
    switch (msg.type) {
      case 'sync.snapshot': {
        const snap = msg.payload as MatchSnapshot;
        const seq = Number(msg.seq ?? snap.lastMatchSeq ?? 0);
        this.lastAppliedSeq = seq;
        this.lastChatSeq = Math.max(this.lastChatSeq, snap.lastChatSeq ?? 0);
        this.buffer.clear();
        this.syncInFlight = false;
        this.callbacks.onSyncNotice(null);
        this.callbacks.onSnapshot(snap, seq);
        break;
      }

      case 'sync.delta': {
        const payload = msg.payload as {
          fromSeq: number;
          toSeq: number;
          events: Array<{
            seq: number;
            eventId: string;
            eventType: string;
            payload: Record<string, unknown>;
            ts: string;
          }>;
        };
        this.syncInFlight = false;
        if (payload.events.length > 0) {
          this.callbacks.onSyncNotice(
            `Recovered ${payload.events.length} missed event(s) (seq #${payload.events[0].seq}→#${payload.events[payload.events.length - 1].seq})`
          );
          window.setTimeout(() => this.callbacks.onSyncNotice(null), 4500);
        }
        for (const ev of payload.events) {
          this.processEvent({
            seq: ev.seq,
            eventId: ev.eventId,
            eventType: ev.eventType,
            data: ev.payload,
            ts: ev.ts,
          });
        }
        this.flushBuffer();
        break;
      }

      case 'match.event': {
        const payload = msg.payload as { eventType: string; data: Record<string, unknown> };
        this.processEvent({
          seq: Number(msg.seq),
          eventId: String(msg.eventId),
          eventType: payload.eventType,
          data: payload.data,
          ts: String(msg.ts),
        });
        break;
      }

      case 'chat.message': {
        const chat = msg.payload as ChatMessageItem;
        if (chat.chatSeq > this.lastChatSeq) {
          this.lastChatSeq = chat.chatSeq;
        }
        this.callbacks.onChatMessage(chat);
        break;
      }

      case 'chat.moderated': {
        const upd = msg.payload as {
          messageId: string;
          status: 'FLAGGED' | 'REJECTED';
          reason: string;
        };
        this.callbacks.onChatModerated(upd);
        break;
      }

      case 'presence': {
        const p = msg.payload as { viewers: number };
        this.callbacks.onPresence(p.viewers);
        break;
      }
    }
  }

  private processEvent(ev: IncomingMatchEvent): void {
    // Dedup already-applied events
    if (ev.seq <= this.lastAppliedSeq) return;

    if (ev.seq === this.lastAppliedSeq + 1) {
      this.lastAppliedSeq = ev.seq;
      this.callbacks.onOrderedEvent(ev);
      this.flushBuffer();
      return;
    }

    // Gap detected: buffer event and request missing range
    this.buffer.set(ev.seq, ev);
    if (!this.syncInFlight && this.ws?.readyState === WebSocket.OPEN) {
      this.syncInFlight = true;
      this.ws.send(
        JSON.stringify({
          type: 'sync.request',
          matchId: this.matchId,
          fromMatchSeq: this.lastAppliedSeq + 1,
        })
      );
    }
  }

  private flushBuffer(): void {
    while (this.buffer.has(this.lastAppliedSeq + 1)) {
      const next = this.buffer.get(this.lastAppliedSeq + 1)!;
      this.buffer.delete(next.seq);
      this.lastAppliedSeq = next.seq;
      this.callbacks.onOrderedEvent(next);
    }
  }
}
