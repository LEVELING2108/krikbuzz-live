import type { Pool } from "pg";
import { templateLine } from "../ai/commentary.js";
import type { Limits } from "../chat/rate-limit.js";
import { listBallsSince, recentSince, type Ball } from "../matches/balls.js";

export interface CatchUpOptions {
  /** Writes AI lines for a few balls in one call, by seq. Must not throw. */
  commentate: (balls: Ball[]) => Promise<Map<number, string>>;
  /** How long an innings waits before the AI is asked about it again, on any instance. */
  retryMs?: number;
  /** How often this instance looks for balls to fill in, however many fans open the match. */
  checkMs?: number;
}

interface Deps {
  pool: Pool;
  limits: Limits;
  /** Stores a line and sends it to every fan of the match. */
  publish: (ball: Ball, line: string) => Promise<void>;
}

// A small model often miscounts a long list, and the first lines arrive sooner.
const GROUP = 20;

/**
 * Gets AI lines for the balls a fan sees on opening a match: the previous match and this one. Most
 * are bowled with nobody watching, and keep their built line when the free AI limits are used up.
 * Asking only when someone looks takes a few calls a visit, not a call for each of the day's 490
 * innings. Never throws.
 */
export function createCatchUp(
  { pool, limits, publish }: Deps,
  { commentate, retryMs = 2 * 60_000, checkMs = 30_000 }: CatchUpOptions,
): (matchId: string) => Promise<void> {
  const checked = new Map<string, number>();
  const running = new Set<string>();

  return async (matchId) => {
    if (running.has(matchId) || Date.now() - (checked.get(matchId) ?? -Infinity) < checkMs) return;
    running.add(matchId);
    checked.set(matchId, Date.now());
    try {
      const balls = await listBallsSince(pool, matchId, await recentSince(pool, matchId));
      // A ball with no line yet is about to get one.
      const plain = balls.filter((ball) => ball.commentary === templateLine(ball));
      // Newest first, as the feed shows them.
      for (const innings of [...new Set(plain.map((ball) => ball.innings))].reverse()) {
        if (!(await limits.limiter(`catch-up:${matchId}`, 1, retryMs).take(innings)).allowed) continue;
        const left = plain.filter((ball) => ball.innings === innings);
        while (left.length > 0) {
          const group = left.splice(-GROUP);
          const lines = await commentate(group);
          for (const ball of group) {
            const line = lines.get(ball.seq);
            if (line) await publish(ball, line);
          }
        }
      }
    } catch (error) {
      console.error("Catching up on commentary failed:", error);
    } finally {
      running.delete(matchId);
    }
  };
}
