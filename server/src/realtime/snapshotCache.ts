/**
 * Per-match snapshot cache keyed by latest match_seq.
 * Protects PostgreSQL during reconnect storms (thundering herd):
 * hundreds of clients reconnecting at the same sequence number hit RAM.
 */
interface CachedSnapshot<T> {
  matchSeq: number;
  data: T;
  serialized: string;
  cachedAt: number;
}

export class SnapshotCache {
  private readonly cache = new Map<string, CachedSnapshot<unknown>>();

  get<T>(matchId: string, expectedSeq?: number): CachedSnapshot<T> | null {
    const entry = this.cache.get(matchId);
    if (!entry) return null;
    if (expectedSeq !== undefined && entry.matchSeq !== expectedSeq) return null;
    return entry as CachedSnapshot<T>;
  }

  set<T>(matchId: string, matchSeq: number, data: T): CachedSnapshot<T> {
    const entry: CachedSnapshot<T> = {
      matchSeq,
      data,
      serialized: JSON.stringify(data),
      cachedAt: Date.now(),
    };
    this.cache.set(matchId, entry);
    return entry;
  }

  invalidate(matchId: string): void {
    this.cache.delete(matchId);
  }
}

export const snapshotCache = new SnapshotCache();
