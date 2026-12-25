type Result = { allowed: true } | { allowed: false; retryAfterMs: number };

/**
 * Allows `limit` actions per `windowMs` for each key, over a sliding window.
 * Kept in memory, so each server instance counts on its own.
 */
export class RateLimiter {
  private readonly recent = new Map<number, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: number): Result {
    const now = this.now();
    const times = (this.recent.get(key) ?? []).filter((time) => time > now - this.windowMs);

    if (times.length >= this.limit) {
      this.recent.set(key, times);
      return { allowed: false, retryAfterMs: times[0]! + this.windowMs - now };
    }
    times.push(now);
    this.recent.set(key, times);
    this.forgetIdle(now);
    return { allowed: true };
  }

  /** Drops fans with nothing in the window, so memory does not grow with every fan ever seen. */
  private forgetIdle(now: number): void {
    if (this.recent.size < 10_000) return;
    for (const [key, times] of this.recent) {
      if (times.at(-1)! <= now - this.windowMs) this.recent.delete(key);
    }
  }
}

/** A limit that may be counted in this process or, with several instances, in Redis. */
export interface Limiter {
  take(key: number): Promise<Result>;
}

/** Makes the named limits: one count per name and key, however many instances ask. */
export interface Limits {
  limiter(name: string, limit: number, windowMs: number): Limiter;
}

/** Counts in this process. Servers given the same one share their counts, as instances share Redis. */
export function memoryLimits(): Limits {
  const made = new Map<string, RateLimiter>();
  return {
    limiter(name, limit, windowMs) {
      let counter = made.get(name);
      if (!counter) made.set(name, (counter = new RateLimiter(limit, windowMs)));
      return { take: async (key) => counter.take(key) };
    },
  };
}
