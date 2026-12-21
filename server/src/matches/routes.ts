import { Router } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { listBallsSince, parseSince } from "./balls.js";
import { findMatch, listMatches } from "./matches.js";

// Reading the score is public; only actions such as predicting need a login.
export function matchRoutes({ pool, jwtSecret, simulator }: AppDeps): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    res.json({ matches: await listMatches(pool) });
  });

  router.get("/:id/balls", async (req, res) => {
    const since = parseSince(req.query.since);
    if (since === null) {
      res.status(400).json({ error: "since must be a whole number, 0 or more" });
      return;
    }
    if (!(await findMatch(pool, req.params.id))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    res.json({ balls: await listBallsSince(pool, req.params.id, since) });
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
