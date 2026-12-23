import express, { type ErrorRequestHandler } from "express";
import type { Pool } from "pg";
import type { Generate } from "./ai/generate.js";
import { askRoutes } from "./ask/routes.js";
import { authRoutes } from "./auth/routes.js";
import { createModerator, type Moderator } from "./chat/moderation.js";
import { chatRoutes } from "./chat/routes.js";
import { matchRoutes } from "./matches/routes.js";
import { predictionRoutes } from "./predictions/routes.js";
import type { Simulator } from "./simulator/simulator.js";

export interface AppDeps {
  pool: Pool;
  jwtSecret: string;
  simulator: Simulator;
  moderator: Moderator;
  /** Answers "Ask the match" questions, or null when no AI is set up. */
  ai: Generate | null;
  /** Sends a message to every fan watching a match. */
  publish: (matchId: string, message: { type: string; [field: string]: unknown }) => void;
}

export function createApp({
  pool,
  jwtSecret,
  simulator,
  moderator = createModerator(null),
  ai = null,
  publish = () => {},
}: Pick<AppDeps, "pool" | "jwtSecret" | "simulator"> & Partial<AppDeps>) {
  const deps = { pool, jwtSecret, simulator, moderator, ai, publish };
  const app = express();

  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRoutes(pool, jwtSecret));
  app.use("/api/matches", matchRoutes(deps));
  app.use("/api/matches/:id/predictions", predictionRoutes(deps));
  app.use("/api/matches/:id/chat", chatRoutes(deps));
  app.use("/api/matches/:id/ask", askRoutes(deps));

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  app.use(handleError);

  return app;
}

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  // Errors from express.json(), such as malformed JSON, carry a 4xx status.
  if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: "Invalid request body" });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Something went wrong" });
};
