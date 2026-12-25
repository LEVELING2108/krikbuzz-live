import type { Pool } from "pg";
import { listLatestInnings, type Ball } from "../matches/balls.js";
import { findMatch } from "../matches/matches.js";
import { scoreboard } from "../matches/scoreboard.js";
import { activeSubscriptions, forgetSubscription, type PushSubscription } from "./subscriptions.js";

/** Sends one push message to one browser. Rejects with `statusCode` when the push service says no. */
export type SendPush = (subscription: PushSubscription, payload: string) => Promise<void>;

interface Options {
  pool: Pool;
  send: SendPush;
  /** How long a fan's alerts stay on. The demo match never ends, so they stop by themselves. */
  forMs: number;
}

/**
 * Alerts every fan of the match who turned wicket alerts on, when a wicket falls. Called after the
 * ball has gone out, by the instance that bowled it, so each wicket is sent once. Never throws.
 */
export function createWicketAlerts({ pool, send, forMs }: Options) {
  return async function alertWicket(ball: Ball): Promise<void> {
    if (!ball.wicket) return;
    try {
      // Alerts that have run their time are dropped first, so they are never sent again.
      await pool.query(
        "DELETE FROM push_subscriptions WHERE match_id = $1 AND created_at <= now() - make_interval(secs => $2)",
        [ball.matchId, forMs / 1000],
      );
      const subscriptions = await activeSubscriptions(pool, ball.matchId, forMs);
      if (subscriptions.length === 0) return;

      const match = await findMatch(pool, ball.matchId);
      const innings = (await listLatestInnings(pool, ball.matchId)).filter((b) => b.seq <= ball.seq);
      const score = scoreboard(innings);
      // Odd innings are batted by the first team, as the simulator bowls them.
      const team = match ? (ball.innings % 2 === 1 ? match.teamA : match.teamB) : "";
      const payload = JSON.stringify({
        title: `Wicket! ${team} ${score.runs}/${score.wickets}`.replace("  ", " "),
        body: `${ball.bowler} to ${ball.batter}, out · ${score.overs} overs`,
        url: `/match/${ball.matchId}`,
        // One alert per match on screen: a new wicket replaces the last one instead of piling up.
        tag: `wicket-${ball.matchId}`,
      });

      await Promise.all(subscriptions.map(async (subscription) => {
        try {
          await send(subscription, payload);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // 404 and 410: the browser unsubscribed or the subscription expired. Anything else may pass.
          if (status === 404 || status === 410) await forgetSubscription(pool, subscription.endpoint);
          else console.error("Wicket alert not sent:", status ?? (error instanceof Error ? error.message : error));
        }
      }));
    } catch (error) {
      console.error("Wicket alerts failed:", error);
    }
  };
}
