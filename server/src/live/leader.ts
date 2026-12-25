/** A lock that one instance holds for a while, and must renew to keep. */
export interface Lock {
  /** Takes the lock if it is free, or renews it if this instance already holds it. */
  hold(): Promise<boolean>;
  /** Lets go at once, so another instance need not wait for it to expire. */
  release(): Promise<void>;
}

export interface LockTiming {
  /** How long the lock lasts without being renewed: how soon another instance takes over a dead one. */
  ttlMs: number;
  /** How often the lock is renewed, or tried for. Well under ttlMs. */
  renewMs: number;
}

/** Something that runs on one instance only, such as the simulator. */
interface Runnable {
  start(): void;
  stop(): Promise<void>;
}

/**
 * Runs `work` only while this instance holds the lock: with 2 instances, exactly one simulator
 * bowls. If the lock can't be reached, nothing changes until it can, so a short Redis hiccup
 * neither stops the match nor starts a second simulator.
 */
export function runWhileLeader(work: Runnable, lock: Lock, { renewMs }: LockTiming): { stop(): Promise<void> } {
  let leading = false;
  let stopped = false;

  async function check() {
    try {
      const held = await lock.hold();
      if (stopped) return;
      if (held && !leading) {
        leading = true;
        console.log("This instance now runs the simulator");
        work.start();
      } else if (!held && leading) {
        leading = false;
        console.log("Another instance runs the simulator now");
        await work.stop();
      }
    } catch (error) {
      console.error("Simulator lock could not be checked:", error instanceof Error ? error.message : error);
    }
  }

  void check();
  const timer = setInterval(() => void check(), renewMs);
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await work.stop();
      if (leading) await lock.release().catch(() => {});
      leading = false;
    },
  };
}

/** Locks for instances in one process, for tests: a stand-in for the Redis lock. */
export function memoryLocks(now: () => number = Date.now): (timing: LockTiming) => Lock {
  let holder: object | null = null;
  let expires = 0;
  return ({ ttlMs }) => {
    const self = {};
    return {
      async hold() {
        if (holder === self || holder === null || now() >= expires) {
          holder = self;
          expires = now() + ttlMs;
          return true;
        }
        return false;
      },
      async release() {
        if (holder === self) holder = null;
      },
    };
  };
}
