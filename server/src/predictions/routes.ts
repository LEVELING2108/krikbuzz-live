import { Router } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { User } from "../auth/users.js";
import { latestInnings } from "../matches/balls.js";
import { findMatch } from "../matches/matches.js";
import { OVERS_PER_INNINGS } from "../simulator/engine.js";
import { BUCKETS, createPrediction, listMyPredictions, type Bucket } from "./predictions.js";

const ERRORS = {
  locked: "Predictions for this over are closed",
  duplicate: "You have already predicted this over",
};

const isWhole = (value: unknown, min: number, max = Infinity): value is number =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;

export function predictionRoutes({ pool, jwtSecret }: AppDeps): Router {
  const router = Router({ mergeParams: true });

  // The caller's own predictions, so the app can show each pick and its points.
  router.get("/", requireAuth(pool, jwtSecret), async (req, res) => {
    const matchId = (req.params as { id: string }).id;
    if (!(await findMatch(pool, matchId))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    const user = res.locals.user as User;
    res.json({ predictions: await listMyPredictions(pool, user.id, matchId) });
  });

  router.post("/", requireAuth(pool, jwtSecret), requireRole("fan"), async (req, res) => {
    const matchId = (req.params as { id: string }).id;
    const { innings, over, bucket } = req.body ?? {};

    let error: string | undefined;
    if (!BUCKETS.includes(bucket)) error = `bucket must be ${BUCKETS.join(", ")}`;
    else if (!isWhole(over, 1, OVERS_PER_INNINGS)) {
      error = `over must be a whole number from 1 to ${OVERS_PER_INNINGS}`;
    }
    else if (!isWhole(innings, 1)) error = "innings must be a whole number, 1 or more";
    if (error) {
      res.status(400).json({ error });
      return;
    }

    if (!(await findMatch(pool, matchId))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    // Predictions are for what comes next, not for an innings that may never be played.
    if (innings > (await latestInnings(pool, matchId)) + 1) {
      res.status(400).json({ error: "Only the current and next innings can be predicted" });
      return;
    }

    const user = res.locals.user as User;
    const result = await createPrediction(pool, user.id, {
      matchId,
      innings,
      over,
      bucket: bucket as Bucket,
    });
    if ("error" in result) {
      res.status(409).json({ error: ERRORS[result.error] });
      return;
    }
    res.status(201).json({ prediction: result.prediction });
  });

  return router;
}
