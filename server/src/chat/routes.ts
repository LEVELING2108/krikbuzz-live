import { Router } from "express";
import type { AppDeps } from "../app.js";
import { requireAuth } from "../auth/middleware.js";
import type { User } from "../auth/users.js";
import { findMatch } from "../matches/matches.js";
import { recentMessages, saveMessage } from "./messages.js";
import { RateLimiter } from "./rate-limit.js";

const MAX_LENGTH = 280;

export function chatRoutes({ pool, jwtSecret, moderator, publish }: AppDeps): Router {
  const router = Router({ mergeParams: true });
  // The brief's limit: 5 messages per 10 seconds per fan.
  const limiter = new RateLimiter(5, 10_000);

  router.get("/", async (req, res) => {
    const matchId = (req.params as { id: string }).id;
    if (!(await findMatch(pool, matchId))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }
    res.json({ messages: await recentMessages(pool, matchId) });
  });

  router.post("/", requireAuth(pool, jwtSecret), async (req, res) => {
    const matchId = (req.params as { id: string }).id;
    const user = res.locals.user as User;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > MAX_LENGTH) {
      res.status(400).json({ error: `text must be 1 to ${MAX_LENGTH} characters` });
      return;
    }
    if (!(await findMatch(pool, matchId))) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    // Counted before moderation, so flooding the chat cannot flood the AI either.
    const slot = limiter.take(user.id);
    if (!slot.allowed) {
      res.set("Retry-After", String(Math.ceil(slot.retryAfterMs / 1000)));
      res.status(429).json({ error: "Slow down: at most 5 messages every 10 seconds" });
      return;
    }
    if (!(await moderator(text)).allowed) {
      res.status(422).json({ error: "This message breaks the chat rules" });
      return;
    }

    const message = await saveMessage(pool, { matchId, userId: user.id, text });
    publish(matchId, { type: "chat", message });
    res.status(201).json({ message });
  });

  return router;
}
