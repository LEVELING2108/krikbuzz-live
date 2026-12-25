import { Router } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth } from "../auth/middleware.js";
import type { User } from "../auth/users.js";
import { findMatch } from "../matches/matches.js";
import { parseSubscription, removeSubscription, saveSubscription } from "./subscriptions.js";

const BAD_SUBSCRIPTION = "subscription must be a browser push subscription: an https endpoint from a push service, with keys";

/** Wicket alerts for a match, at /api/matches/:id/push. Each fan turns them on per browser. */
export function pushRoutes({ pool, jwtSecret }: AppDeps): Router {
  const router = Router({ mergeParams: true });

  router.post("/", requireAuth(pool, jwtSecret), async (req, res) => {
    const matchId = (req.params as { id: string }).id;
    const subscription = parseSubscription(req.body);
    if (!subscription) {
      res.status(400).json({ error: BAD_SUBSCRIPTION });
      return;
    }
    if (!(await findMatch(pool, matchId))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    await saveSubscription(pool, (res.locals.user as User).id, matchId, subscription);
    res.status(201).json({ subscribed: true });
  });

  router.delete("/", requireAuth(pool, jwtSecret), async (req, res) => {
    const endpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
    if (endpoint) await removeSubscription(pool, (res.locals.user as User).id, endpoint);
    res.status(204).end();
  });

  return router;
}
