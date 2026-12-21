import { Router } from "express";
import type { Pool } from "pg";
import { hashPassword, verifyPassword } from "./passwords.js";
import { createToken } from "./tokens.js";
import { createFan, findLogin, normalizeEmail } from "./users.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function authRoutes(pool: Pool, jwtSecret: string): Router {
  const router = Router();
  // Checked when the email is unknown, so both failures take the same time.
  const unknownUserHash = hashPassword("no such user");

  router.post("/signup", async (req, res) => {
    const email = normalizeEmail(text(req.body?.email));
    const password = text(req.body?.password);
    const name = text(req.body?.name).trim();

    let error: string | undefined;
    if (!EMAIL.test(email) || email.length > 254) error = "Enter a valid email address";
    else if (password.length < 8 || password.length > 200) error = "Password must be 8 to 200 characters";
    else if (!name || name.length > 80) error = "Name must be 1 to 80 characters";
    if (error) {
      res.status(400).json({ error });
      return;
    }

    // Any role in the request is ignored: signup only ever creates fans.
    const user = await createFan(pool, { email, passwordHash: await hashPassword(password), name });
    if (!user) {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    res.status(201).json({ token: createToken(user.id, jwtSecret), user });
  });

  router.post("/login", async (req, res) => {
    const email = normalizeEmail(text(req.body?.email));
    const password = text(req.body?.password);
    if (!email || !password) {
      res.status(400).json({ error: "Enter your email and password" });
      return;
    }

    const login = await findLogin(pool, email);
    const matches = await verifyPassword(password, login?.passwordHash ?? (await unknownUserHash));
    if (!login || !matches) {
      res.status(401).json({ error: "Wrong email or password" });
      return;
    }
    res.json({ token: createToken(login.user.id, jwtSecret), user: login.user });
  });

  return router;
}
