import type { RequestHandler } from "express";
import type { Pool } from "pg";
import { readToken } from "./tokens.js";
import { findUserById, type Role, type User } from "./users.js";

/** Requires a valid Bearer token and puts the user in res.locals.user. */
export function requireAuth(pool: Pool, jwtSecret: string): RequestHandler {
  return async (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    const userId = token ? readToken(token, jwtSecret) : null;
    // The role comes from the database, not the token, so a role change applies at once.
    const user = userId === null ? null : await findUserById(pool, userId);
    if (!user) {
      res.status(401).set("WWW-Authenticate", "Bearer").json({ error: "Log in to continue" });
      return;
    }
    res.locals.user = user;
    next();
  };
}

/** Use after requireAuth. */
export function requireRole(role: Role): RequestHandler {
  return (_req, res, next) => {
    if ((res.locals.user as User | undefined)?.role !== role) {
      res.status(403).json({ error: `This needs the ${role} role` });
      return;
    }
    next();
  };
}
