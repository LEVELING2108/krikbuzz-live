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

  // Without an action it bowls one ball.
  router.post("/:id/simulate", requireAuth(pool, jwtSecret), requireRole("admin"), async (req, res) => {
    if (req.params.id !== simulator.matchId) {
      res.status(404).json({ error: "This match has no simulator" });
      return;
    }
    switch (req.body?.action ?? "step") {
      case "start":
        simulator.start();
        res.json({ running: simulator.isRunning });
        return;
      case "stop":
        await simulator.stop();
        res.json({ running: simulator.isRunning });
        return;
      case "step": {
        const ball = await simulator.step();
        res.json({ running: simulator.isRunning, ball });
        return;
      }
      default:
        res.status(400).json({ error: "action must be start, stop or step" });
    }
  });

  return router;
}
