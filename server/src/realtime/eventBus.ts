import { EventEmitter } from 'node:events';

export interface RealtimeMatchEvent {
  matchId: string;
  seq: number;
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  ts: string;
}

export interface RealtimeChatEvent {
  matchId: string;
  chatSeq: number;
  kind: 'message' | 'moderated';
  payload: Record<string, unknown>;
  ts: string;
}

/**
 * Clean EventBus seam.
 * Starts in-process for single-node deployments; can be backed by
 * PostgreSQL LISTEN/NOTIFY or Redis Pub/Sub for horizontal scaling.
 */
class MatchEventBus extends EventEmitter {
  emitMatchEvent(event: RealtimeMatchEvent): void {
    this.emit('match.event', event);
  }

  onMatchEvent(handler: (event: RealtimeMatchEvent) => void): () => void {
    this.on('match.event', handler);
    return () => this.off('match.event', handler);
  }

  emitChatEvent(event: RealtimeChatEvent): void {
    this.emit('chat.event', event);
  }

  onChatEvent(handler: (event: RealtimeChatEvent) => void): () => void {
    this.on('chat.event', handler);
    return () => this.off('chat.event', handler);
  }
}

export const eventBus = new MatchEventBus();
eventBus.setMaxListeners(50);
