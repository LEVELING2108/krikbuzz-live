import { Router, type Response } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { listBallsSince, listLatestInnings, parseSince, recentSince, SINCE_ERROR } from "./balls.js";
import { findMatch, listMatches } from "./matches.js";
import { scoreboard } from "./scoreboard.js";
import { leaderboard } from "../predictions/scoring.js";
import { listRecentSummaries } from "../summary/store.js";

/** Balls read from the database and written out at a time. */
export const BALLS_PER_CHUNK = 1000;

// Reading the score is public; only actions such as predicting need a login.
export function matchRoutes({ pool, jwtSecret, simulator }: AppDeps): Router {
  const router = Router();

  /**
   * Writes { "balls": [...] } a chunk at a time, so a long history (since=0 covers every ball since
   * launch) never has to fit in memory at once. The reply is the same as building it whole.
   */
  async function sendBallsSince(res: Response, matchId: string, since: number) {
    res.status(200).type("json");
    try {
      await write(res, '{"balls":[');
      let after = since;
      let first = true;
      for (;;) {
        if (res.destroyed) return; // The client has gone, so stop reading.
        const page = await listBallsSince(pool, matchId, after, BALLS_PER_CHUNK);
        if (page.length === 0) break;
        await write(res, (first ? "" : ",") + page.map((ball) => JSON.stringify(ball)).join(","));
        first = false;
        after = page.at(-1)!.seq;
        if (page.length < BALLS_PER_CHUNK) break;
      }
      res.end("]}");
    } catch (error) {
      // Part of the reply may already be sent, so cut it off: a client never sees a list that
      // looks complete but is not.
      console.error("Sending balls failed:", error);
      res.destroy();
    }
  }

  router.get("/", async (_req, res) => {
    const matches = await Promise.all(
      (await listMatches(pool)).map(async (match) => {
        const [balls, since] = await Promise.all([listLatestInnings(pool, match.id), recentSince(pool, match.id)]);
        return {
          ...match,
          score: { innings: balls[0]?.innings ?? 1, ...scoreboard(balls) },
          recentSince: since,
        };
      }),
    );
    res.json({ matches });
  });

  router.get("/:id/balls", async (req, res) => {
    const since = parseSince(req.query.since);
    if (since === null) {
      res.status(400).json({ error: SINCE_ERROR });
      return;
    }
    if (!(await findMatch(pool, req.params.id))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    await sendBallsSince(res, req.params.id, since);
  });

  router.get("/:id/summaries", async (req, res) => {
    if (!(await findMatch(pool, req.params.id))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    res.json({ summaries: await listRecentSummaries(pool, req.params.id) });
  });

  router.get("/:id/leaderboard", async (req, res) => {
    if (!(await findMatch(pool, req.params.id))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    res.json({ leaderboard: await leaderboard(pool, req.params.id) });
  });

  // Bowls one extra ball. There is no way to stop the demo match, which must always be live.
  router.post("/:id/simulate", requireAuth(pool, jwtSecret), requireRole("admin"), async (req, res) => {
    if (req.params.id !== simulator.matchId) {
      res.status(404).json({ error: "This match has no simulator" });
      return;
    }
    res.json({ ball: await simulator.step() });
  });

  return router;
}

/** Writes a chunk, and waits while the client is slow to read it. */
function write(res: Response, chunk: string): Promise<void> {
  if (res.write(chunk)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      res.off("drain", done);
      res.off("close", done);
      resolve();
    };
    res.once("drain", done);
    res.once("close", done);
  });
}
