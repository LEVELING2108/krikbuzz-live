import { join } from "node:path";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { Pool } from "pg";
import type { Generate } from "./ai/generate.js";
import { askRoutes } from "./ask/routes.js";
import { authRoutes } from "./auth/routes.js";
import { createModerator, type Moderator } from "./chat/moderation.js";
import { chatRoutes } from "./chat/routes.js";
import { memoryLimits, type Limits } from "./chat/rate-limit.js";
import { matchRoutes } from "./matches/routes.js";
import { predictionRoutes } from "./predictions/routes.js";
import { pushRoutes } from "./push/routes.js";
import type { Simulator } from "./simulator/simulator.js";

export interface AppDeps {
  pool: Pool;
  jwtSecret: string;
  simulator: Simulator;
  moderator: Moderator;
  /** Answers "Ask the match" questions, or null when no AI is set up. */
  ai: Generate | null;
  /** How long "Ask the match" waits for the AI before telling the fan to try later. */
  askTimeoutMs: number;
  /** Sends a message to every fan watching a match. */
  publish: (matchId: string, message: { type: string; [field: string]: unknown }) => void;
  /** Where the chat and Ask limits are counted: shared by every instance. */
  limits: Limits;
}

type AppOptions = Pick<AppDeps, "pool" | "jwtSecret" | "simulator"> & Partial<AppDeps> & {
  /** The built web app (web/dist), served on the same address as the API. Null for API only. */
  webDir?: string | null;
  /** Names this instance in an X-Instance header, to show which of several answered. */
  instance?: string | null;
  /** The public key browsers need to turn on wicket alerts; null when push isn't set up. */
  pushPublicKey?: string | null;
};

export function createApp({
  pool,
  jwtSecret,
  simulator,
  moderator = createModerator(null),
  ai = null,
  askTimeoutMs = 10_000,
  publish = () => {},
  limits = memoryLimits(),
  webDir = null,
  instance = null,
  pushPublicKey = null,
}: AppOptions) {
  const deps = { pool, jwtSecret, simulator, moderator, ai, askTimeoutMs, publish, limits };
  const app = express();

  if (instance) {
    app.use((_req, res, next) => {
      res.set("X-Instance", instance);
      next();
    });
  }
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api/auth", authRoutes(pool, jwtSecret));
  app.use("/api/matches", matchRoutes(deps));
  app.use("/api/matches/:id/predictions", predictionRoutes(deps));
  app.use("/api/matches/:id/chat", chatRoutes(deps));
  app.use("/api/matches/:id/ask", askRoutes(deps));
  app.use("/api/matches/:id/push", pushRoutes(deps));
  app.get("/api/push/key", (_req, res) => {
    if (pushPublicKey) res.json({ publicKey: pushPublicKey });
    else res.status(404).json({ error: "Wicket alerts are not set up" });
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });
  if (webDir) serveWeb(app, webDir);
  app.use(handleError);

  return app;
}

/**
 * Serves the built web app. Its assets have hashed names, so they never change and can be cached
 * for good. Everything else, index.html above all, is checked on every visit so a new deploy shows
 * at once. The app picks its page from the address, so any other page address gets index.html.
 */
function serveWeb(app: Express, webDir: string) {
  app.use(
    express.static(webDir, {
      cacheControl: false,
      setHeaders: (res, path) => {
        const hashed = path.startsWith(join(webDir, "assets"));
        res.setHeader("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "no-cache");
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    // A missing asset is a real 404: sending the page instead would hide a broken build.
    if (req.path.startsWith("/assets/")) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(join(webDir, "index.html"), { cacheControl: false });
  });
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
