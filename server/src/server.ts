import { createServer } from "node:http";
import type { Pool } from "pg";
import { createCommentator, templateLine } from "./ai/commentary.js";
import type { Generate } from "./ai/generate.js";
import { createApp } from "./app.js";
import type { Moderator } from "./chat/moderation.js";
import { Hub, type HubOptions } from "./live/hub.js";
import { setCommentary, type Ball } from "./matches/balls.js";
import { leaderboard, scoreFinishedOvers } from "./predictions/scoring.js";
import { Simulator, type SimulatorOptions } from "./simulator/simulator.js";

interface Options extends HubOptions, Pick<SimulatorOptions, "intervalMs" | "random"> {
  pool: Pool;
  jwtSecret: string;
  moderator?: Moderator;
  /** Answers "Ask the match" questions. */
  ai?: Generate | null;
  /** Writes the commentary line for a ball. Must not throw. */
  commentate?: (ball: Ball) => Promise<string>;
  /** The built web app, served alongside the API. */
  webDir?: string | null;
}

/** Wires the API, the WebSocket hub and the simulator together on one HTTP server. */
export function createLiveServer({
  pool,
  jwtSecret,
  intervalMs,
  random,
  heartbeatMs,
  moderator,
  ai = null,
  commentate = createCommentator(null),
  webDir = null,
}: Options) {
  const simulator = new Simulator(pool, {
    intervalMs,
    random,
    onBall: (ball) => {
      hub.broadcastBall(ball);
      // After the broadcast, and without waiting, so scoring never delays the feed.
      // Neither waits: the next ball never depends on the AI or on scoring.
      void scoreAndAnnounce(ball.matchId);
      void commentOn(ball);
    },
  });
  const server = createServer(createApp({
      pool,
      jwtSecret,
      simulator,
      moderator,
      ai,
      publish: (matchId, message) => hub.broadcast(matchId, message),
      webDir,
    }),
  );
  const hub = new Hub(server, pool, { heartbeatMs });

  async function commentOn(ball: Ball) {
    try {
      // AI calls are kept for balls someone is watching, so free quotas last for real viewers.
      const commentary = hub.hasFans(ball.matchId) ? await commentate(ball) : templateLine(ball);
      await setCommentary(pool, ball.matchId, ball.seq, commentary);
      // "ballSeq", not "seq": only ball messages carry a seq, so clients can rely on it.
      hub.broadcast(ball.matchId, { type: "commentary", ballSeq: ball.seq, commentary });
    } catch (error) {
      console.error("Commentary failed:", error);
    }
  }

  async function scoreAndAnnounce(matchId: string) {
    try {
      if (!(await scoreFinishedOvers(pool, matchId))) return;
      hub.broadcast(matchId, { type: "leaderboard", leaderboard: await leaderboard(pool, matchId) });
    } catch (error) {
      console.error("Scoring failed:", error);
    }
  }
  return { server, hub, simulator };
}
