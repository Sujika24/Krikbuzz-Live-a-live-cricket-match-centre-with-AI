import crypto from 'node:crypto';
import type { DeliveryInput, DismissalType } from '../engine/types.js';
import {
  recordDelivery,
  resetMatch,
  type CommittedDeliveryContext,
} from '../services/matchService.js';
import { env } from '../config/env.js';

type CommentaryEnqueueFn = (job: CommittedDeliveryContext) => void;

function generateRandomDelivery(): DeliveryInput {
  const r = Math.random();
  const idempotencyKey = `sim-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

  if (r < 0.22) {
    return { idempotencyKey, runsBat: 0, extraType: 'NONE', runsExtra: 0, isWicket: false };
  }
  if (r < 0.50) {
    return { idempotencyKey, runsBat: 1, extraType: 'NONE', runsExtra: 0, isWicket: false };
  }
  if (r < 0.62) {
    return { idempotencyKey, runsBat: 2, extraType: 'NONE', runsExtra: 0, isWicket: false };
  }
  if (r < 0.77) {
    return { idempotencyKey, runsBat: 4, extraType: 'NONE', runsExtra: 0, isWicket: false };
  }
  if (r < 0.86) {
    return { idempotencyKey, runsBat: 6, extraType: 'NONE', runsExtra: 0, isWicket: false };
  }
  if (r < 0.90) {
    return { idempotencyKey, runsBat: 0, extraType: 'WIDE', runsExtra: 1, isWicket: false };
  }
  if (r < 0.925) {
    const nbBat = Math.random() < 0.4 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { idempotencyKey, runsBat: nbBat, extraType: 'NO_BALL', runsExtra: 1, isWicket: false };
  }
  if (r < 0.945) {
    return { idempotencyKey, runsBat: 0, extraType: 'LEG_BYE', runsExtra: 1, isWicket: false };
  }
  const dismissals: DismissalType[] = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT', 'STUMPED'];
  const dismissalType = dismissals[Math.floor(Math.random() * dismissals.length)];
  return {
    idempotencyKey,
    runsBat: 0,
    extraType: 'NONE',
    runsExtra: 0,
    isWicket: true,
    dismissalType,
    dismissedEnd: 'STRIKER',
  };
}

export class BallSimulator {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly resetTimers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();
  private readonly intervals = new Map<string, number>();
  private readonly loopFlags = new Map<string, boolean>();

  constructor(private readonly enqueueCommentary?: CommentaryEnqueueFn) {}

  getStatus(matchId: string) {
    return {
      running: this.timers.has(matchId),
      intervalMs: this.intervals.get(matchId) ?? env.SIMULATOR_INTERVAL_MS,
      loopForever: this.loopFlags.get(matchId) ?? true,
    };
  }

  start(matchId: string, intervalMs = env.SIMULATOR_INTERVAL_MS, loopForever = true) {
    this.loopFlags.set(matchId, loopForever);
    if (this.timers.has(matchId)) {
      return this.getStatus(matchId);
    }
    const safeInterval = Math.max(500, Math.min(3000, intervalMs));
    this.intervals.set(matchId, safeInterval);

    const timer = setInterval(() => {
      void this.tick(matchId);
    }, safeInterval);
    this.timers.set(matchId, timer);

    void this.tick(matchId);
    return this.getStatus(matchId);
  }

  pause(matchId: string) {
    const timer = this.timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(matchId);
    }
    const rt = this.resetTimers.get(matchId);
    if (rt) {
      clearTimeout(rt);
      this.resetTimers.delete(matchId);
    }
    return this.getStatus(matchId);
  }

  async step(matchId: string) {
    return this.tick(matchId);
  }

  async reset(matchId: string) {
    this.pause(matchId);
    await resetMatch(matchId);
    return this.getStatus(matchId);
  }

  stopAll() {
    for (const timer of this.timers.values()) clearInterval(timer);
    for (const rt of this.resetTimers.values()) clearTimeout(rt);
    this.timers.clear();
    this.resetTimers.clear();
  }

  private async tick(matchId: string): Promise<{ progressed: boolean; eventsCount: number }> {
    if (this.inFlight.has(matchId)) {
      return { progressed: false, eventsCount: 0 };
    }
    this.inFlight.add(matchId);
    try {
      const input = generateRandomDelivery();
      const res = await recordDelivery(matchId, input);
      if (res.commentaryJob && this.enqueueCommentary) {
        this.enqueueCommentary(res.commentaryJob);
      }

      const matchDone = res.events.some((e) => e.eventType === 'MATCH_COMPLETED');
      if (matchDone || res.matchAlreadyCompleted) {
        if (this.loopFlags.get(matchId) ?? true) {
          // Always-live demo match: auto-reset & keep looping forever!
          if (!this.resetTimers.has(matchId)) {
            const delayMs = res.matchAlreadyCompleted ? 200 : 3500;
            const rt = setTimeout(() => {
              this.resetTimers.delete(matchId);
              void resetMatch(matchId).catch((err) =>
                console.error(`[simulator] Auto-reset failed for ${matchId}:`, err)
              );
            }, delayMs);
            this.resetTimers.set(matchId, rt);
          }
        } else {
          this.pause(matchId);
        }
      }

      return { progressed: res.events.length > 0, eventsCount: res.events.length };
    } catch (err) {
      console.error(`[simulator] Error on match ${matchId}:`, err);
      return { progressed: false, eventsCount: 0 };
    } finally {
      this.inFlight.delete(matchId);
    }
  }
}
