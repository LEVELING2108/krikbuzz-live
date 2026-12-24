/** A ball as the database stored it: its seq and when it was saved, in ms since 1970. */
export interface Stored {
  seq: number;
  storedAt: number;
}

/** A ball as one fan's connection received it, by this computer's clock. */
export interface Receipt {
  seq: number;
  receivedAt: number;
}

export interface SlowBall {
  seq: number;
  lateFans: number;
  maxDelayMs: number;
}

export interface LoadReport {
  fans: number;
  /** Balls stored once every fan was connected: the ones timed against the 1 second limit. */
  balls: number;
  deliveries: number;
  /** From the ball being stored to a fan receiving it, for those balls. */
  delayMs: { median: number; p95: number; max: number };
  /** For each of those balls, from the first fan receiving it to the last. Uses only this computer's clock. */
  spreadMs: { median: number; max: number };
  /**
   * Balls stored while fans were still connecting. A fan that connected later can only get these as
   * missed balls, so they are checked for order but not timed against the limit.
   */
  joining: { balls: number; maxDelayMs: number };
  /** Fans that missed a ball, got one twice or got them out of order, joining balls included. */
  incompleteFans: number;
  /** Timed balls that reached at least one fan 1 second or more after being stored, oldest first. */
  slowBalls: SlowBall[];
  passed: boolean;
}

/** The brief: every fan of a match gets each ball within 1 second. */
export const MAX_DELAY_MS = 1000;

/** The value at a percentile, by the nearest-rank method. */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

/**
 * Works out how a load test went. `stored` lists the balls the fans should have got, in order.
 * `openedAt` says when each fan's connection opened; balls stored before the last one opened are
 * joining balls. `clockOffsetMs` is how far this computer's clock is ahead of the real time.
 */
export function loadReport({ stored, fans, openedAt = [], clockOffsetMs }: {
  stored: Stored[];
  fans: Receipt[][];
  openedAt?: number[];
  clockOffsetMs: number;
}): LoadReport {
  const allConnected = Math.max(-Infinity, ...openedAt) - clockOffsetMs;
  const storedAt = new Map(stored.map((ball) => [ball.seq, ball.storedAt]));
  const delays: number[] = [];
  let joiningMax = 0;
  const firstAndLast = new Map<number, [number, number]>();
  const late = new Map<number, SlowBall>();

  for (const receipts of fans) {
    for (const { seq, receivedAt } of receipts) {
      const at = storedAt.get(seq);
      if (at === undefined) continue;
      const delay = receivedAt - clockOffsetMs - at;
      if (at <= allConnected) {
        joiningMax = Math.max(joiningMax, delay);
        continue;
      }
      delays.push(delay);
      const [first, last] = firstAndLast.get(seq) ?? [receivedAt, receivedAt];
      firstAndLast.set(seq, [Math.min(first, receivedAt), Math.max(last, receivedAt)]);
      if (delay >= MAX_DELAY_MS) {
        const slow = late.get(seq) ?? { seq, lateFans: 0, maxDelayMs: 0 };
        late.set(seq, { seq, lateFans: slow.lateFans + 1, maxDelayMs: Math.max(slow.maxDelayMs, delay) });
      }
    }
  }
  const spreads = [...firstAndLast.values()].map(([first, last]) => last - first);
  const delayMs = { median: percentile(delays, 50), p95: percentile(delays, 95), max: Math.max(0, ...delays) };
  // Each fan must get exactly the stored balls, once each, in order. Later balls are left out.
  const expected = stored.map((ball) => ball.seq).join();
  const incompleteFans = fans.filter(
    (receipts) => receipts.map((r) => r.seq).filter((seq) => storedAt.has(seq)).join() !== expected,
  ).length;
  const joiningBalls = stored.filter((ball) => ball.storedAt <= allConnected).length;

  return {
    fans: fans.length,
    balls: stored.length - joiningBalls,
    deliveries: delays.length,
    delayMs,
    spreadMs: { median: percentile(spreads, 50), max: Math.max(0, ...spreads) },
    joining: { balls: joiningBalls, maxDelayMs: joiningMax },
    incompleteFans,
    slowBalls: [...late.values()].sort((a, b) => a.seq - b.seq),
    passed: incompleteFans === 0 && delayMs.max < MAX_DELAY_MS,
  };
}
