import type { Pool } from "pg";
import { insertBall, listCurrentMatchBalls, type Ball } from "../matches/balls.js";
import { advance, bowl, startInnings, type InningsState } from "./engine.js";

export interface SimulatorOptions {
  matchId?: string;
  /**
   * Time between balls. The brief asks for at least one ball every 3 seconds. The default sits just
   * inside that: a timer can fire a few milliseconds late but never early, so a 3-second wait would
   * make most gaps a little over 3 seconds. The time spent storing a ball comes out of the wait.
   */
  intervalMs?: number;
  random?: () => number;
  /** Called with each ball once it is stored. */
  onBall?: (ball: Ball) => void;
}

/** Bowls a never-ending series of matches into the database. */
export class Simulator {
  readonly matchId: string;
  private readonly intervalMs: number;
  private readonly random: () => number;
  private readonly onBall: (ball: Ball) => void;
  private position: { seq: number; state: InningsState } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private loop = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly pool: Pool,
    {
      matchId = "demo",
      intervalMs = 2900,
      random = Math.random,
      onBall = () => {},
    }: SimulatorOptions = {},
  ) {
    this.matchId = matchId;
    this.intervalMs = intervalMs;
    this.random = random;
    this.onBall = onBall;
  }

  /** Whether it is bowling a ball every interval. */
  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.schedule(0, ++this.loop);
  }

  /** Stops the ticking and waits for a ball in progress to be stored. */
  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.queue;
  }

  /** Bowls and stores one ball. Calls are queued, so balls never overlap. */
  step(): Promise<Ball> {
    const result = this.queue.then(() => this.bowlNext());
    this.queue = result.catch(() => undefined);
    return result;
  }

  private schedule(delay: number, loop: number): void {
    this.timer = setTimeout(async () => {
      const startedAt = performance.now();
      try {
        await this.step();
      } catch (error) {
        // Keep going: the next tick reloads the position and tries again.
        console.error("Simulator could not store a ball:", error);
      }
      // Subtract the time spent storing, so the pace does not drift.
      const next = Math.max(0, this.intervalMs - (performance.now() - startedAt));
      // After a quick stop and start, only the newest loop may continue.
      if (this.running && loop === this.loop) this.schedule(next, loop);
    }, delay);
  }

  private async bowlNext(): Promise<Ball> {
    const { seq, state } = this.position ?? (await this.loadPosition());
    // Forget the position until the ball is stored. If storing fails, for example because
    // another instance has already used this seq, the next step reloads from the database.
    this.position = null;
    const ball = await insertBall(this.pool, {
      matchId: this.matchId,
      seq: seq + 1,
      ...bowl(state, this.random),
    });
    this.position = { seq: ball.seq, state: advance(state, ball) };
    this.onBall(ball);
    return ball;
  }

  /**
   * Rebuilds the position from the stored balls of the current match, so a restart continues
   * mid-over and a chase still knows its target.
   */
  private async loadPosition() {
    const balls = await listCurrentMatchBalls(this.pool, this.matchId);
    return { seq: balls.at(-1)?.seq ?? 0, state: replay(balls) };
  }
}

/**
 * The state after the stored balls. Balls stored under older rules may run on after the point where
 * today's rules end an innings: those are skipped, so the next ball starts the next innings.
 */
export function replay(balls: Ball[]): InningsState {
  let state = startInnings(balls[0]?.innings ?? 1);
  for (const ball of balls) {
    if (ball.innings > state.innings) {
      const chasing = ball.innings % 2 === 0;
      state = startInnings(ball.innings, chasing ? state.runs + 1 : null);
    }
    if (ball.innings === state.innings) state = advance(state, ball);
  }
  return state;
}
