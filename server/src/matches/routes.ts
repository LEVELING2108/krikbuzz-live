import { Router } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { listBallsSince, listLatestInnings, parseSince, SINCE_ERROR } from "./balls.js";
import { findMatch, listMatches } from "./matches.js";
import { scoreboard } from "./scoreboard.js";
import { leaderboard } from "../predictions/scoring.js";

// Reading the score is public; only actions such as predicting need a login.
export function matchRoutes({ pool, jwtSecret, simulator }: AppDeps): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const matches = await Promise.all(
      (await listMatches(pool)).map(async (match) => {
        const balls = await listLatestInnings(pool, match.id);
        return { ...match, score: { innings: balls[0]?.innings ?? 1, ...scoreboard(balls) } };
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
    res.json({ balls: await listBallsSince(pool, req.params.id, since) });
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
