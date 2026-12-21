import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { requireAuth, requireRole } from "../src/auth/middleware.js";
import { migrate } from "../src/db/migrate.js";
import { seedUsers } from "../src/db/seed.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";
const adminPassword = "admin-pass-1";
const fanPassword = "fan-pass-1";

let db: Awaited<ReturnType<typeof createTestDb>>;
let app: express.Express;
let guarded: express.Express;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  await seedUsers(db.pool, { admin: adminPassword, fan: fanPassword });
  app = createApp({ pool: db.pool, jwtSecret, simulator: new Simulator(db.pool) });

  guarded = express();
  guarded.use(requireAuth(db.pool, jwtSecret));
  guarded.get("/me", (_req, res) => void res.json(res.locals.user));
  guarded.get("/admin", requireRole("admin"), (_req, res) => void res.json({ ok: true }));
});

afterAll(() => db?.close());

const signup = (body: object) => request(app).post("/api/auth/signup").send(body);
const login = (email: string, password: string) =>
  request(app).post("/api/auth/login").send({ email, password });
const get = (path: string, token: string) =>
  request(guarded).get(path).set("Authorization", `Bearer ${token}`);

test("signup returns a working token and a fan, without the password hash", async () => {
  const res = await signup({ email: " New@Example.com ", password: "long-enough", name: " New Fan " });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({
    token: expect.any(String),
    user: { id: expect.any(Number), email: "new@example.com", name: "New Fan", role: "fan" },
  });
  expect((await get("/me", res.body.token)).body).toEqual(res.body.user);

  const { rows } = await db.pool.query("SELECT password_hash FROM users WHERE email = 'new@example.com'");
  expect(rows[0].password_hash).toMatch(/^scrypt\$/);
  expect(rows[0].password_hash).not.toContain("long-enough");
});

test("signup cannot create an admin", async () => {
  const res = await signup({ email: "sneaky@example.com", password: "long-enough", name: "S", role: "admin" });
  expect(res.body.user.role).toBe("fan");
  expect((await get("/admin", res.body.token)).status).toBe(403);
});

test("signup rejects an email already in use, whatever its capitals", async () => {
  const res = await signup({ email: "FAN1@example.com", password: "long-enough", name: "Copy" });
  expect(res.status).toBe(409);
});

test.each([
  ["no body", {}],
  ["bad email", { email: "nope", password: "long-enough", name: "X" }],
  ["short password", { email: "a@example.com", password: "short", name: "X" }],
  ["blank name", { email: "a@example.com", password: "long-enough", name: "  " }],
  ["wrong types", { email: ["a@example.com"], password: 12345678, name: {} }],
])("signup rejects %s with 400", async (_label, body) => {
  const res = await signup(body);
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: expect.any(String) });
});

test("malformed JSON gets a JSON 400", async () => {
  const res = await request(app).post("/api/auth/login").type("json").send("{oops");
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: expect.any(String) });
});

test("login returns a token and the user", async () => {
  const res = await login("Fan1@example.com", fanPassword);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    token: expect.any(String),
    user: { id: expect.any(Number), email: "fan1@example.com", name: "Fan One", role: "fan" },
  });
});

test("a wrong password and an unknown email get the same 401", async () => {
  const wrong = await login("fan1@example.com", "not-the-password");
  const unknown = await login("nobody@example.com", "not-the-password");
  expect(wrong.status).toBe(401);
  expect(unknown.status).toBe(401);
  expect(unknown.body).toEqual(wrong.body);
});

test("protected routes reject missing, forged, unsigned and expired tokens", async () => {
  expect((await request(guarded).get("/me")).status).toBe(401);
  const { user } = (await login("fan1@example.com", fanPassword)).body;
  const subject = String(user.id);
  const bad = [
    "garbage",
    jwt.sign({}, "some-other-value-that-is-long-enough", { subject }),
    jwt.sign({}, "", { subject, algorithm: "none" }),
    jwt.sign({}, jwtSecret, { subject, expiresIn: -1 }),
  ];
  for (const token of bad) expect((await get("/me", token)).status).toBe(401);
});

test("admin routes give a fan 403 and let an admin in", async () => {
  const fan = (await login("fan2@example.com", fanPassword)).body;
  const admin = (await login("admin@example.com", adminPassword)).body;
  expect((await get("/admin", fan.token)).status).toBe(403);
  expect((await get("/admin", admin.token)).status).toBe(200);
});

test("a role change applies to tokens already issued", async () => {
  const { token, user } = (
    await signup({ email: "promoted@example.com", password: "long-enough", name: "P" })
  ).body;
  await db.pool.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
  expect((await get("/admin", token)).status).toBe(200);
  await db.pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  expect((await get("/admin", token)).status).toBe(401);
});

test("seeding again keeps one admin and two fans", async () => {
  await seedUsers(db.pool, { admin: adminPassword, fan: fanPassword });
  const { rows } = await db.pool.query(
    "SELECT email, role FROM users WHERE email IN ('admin@example.com', 'fan1@example.com', 'fan2@example.com') ORDER BY email",
  );
  expect(rows).toEqual([
    { email: "admin@example.com", role: "admin" },
    { email: "fan1@example.com", role: "fan" },
    { email: "fan2@example.com", role: "fan" },
  ]);
  await expect(seedUsers(db.pool, { admin: "", fan: "" })).rejects.toThrow("SEED_ADMIN_PASSWORD");
});
