import { createServer } from "node:http";
import type { Pool } from "pg";
import { createApp } from "./app.js";
import type { Moderator } from "./chat/moderation.js";
import { Hub, type HubOptions } from "./live/hub.js";
import { leaderboard, scoreFinishedOvers } from "./predictions/scoring.js";
import { Simulator, type SimulatorOptions } from "./simulator/simulator.js";

interface Options extends HubOptions, Pick<SimulatorOptions, "intervalMs" | "random"> {
  pool: Pool;
  jwtSecret: string;
  moderator?: Moderator;
}

/** Wires the API, the WebSocket hub and the simulator together on one HTTP server. */
export function createLiveServer({
  pool,
  jwtSecret,
  intervalMs,
  random,
  heartbeatMs,
  moderator,
}: Options) {
  const simulator = new Simulator(pool, {
    intervalMs,
    random,
    onBall: (ball) => {
      hub.broadcastBall(ball);
      // After the broadcast, and without waiting, so scoring never delays the feed.
      void scoreAndAnnounce(ball.matchId);
    },
  });
  const server = createServer(createApp({
      pool,
      jwtSecret,
      simulator,
      moderator,
      publish: (matchId, message) => hub.broadcast(matchId, message),
    }),
  );
  const hub = new Hub(server, pool, { heartbeatMs });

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
