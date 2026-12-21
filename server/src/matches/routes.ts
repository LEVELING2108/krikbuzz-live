import { Router } from "express";
import type { Pool } from "pg";
import { listBallsSince, parseSince } from "./balls.js";
import { findMatch, listMatches } from "./matches.js";

// Reading the score is public; only actions such as predicting need a login.
export function matchRoutes(pool: Pool): Router {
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

  return router;
}
