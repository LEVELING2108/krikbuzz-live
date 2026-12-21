import type { Express } from "express";
import request from "supertest";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createToken } from "../src/auth/tokens.js";
import { migrate } from "../src/db/migrate.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";

let db: Awaited<ReturnType<typeof createTestDb>>;
let app: Express;
let simulator: Simulator;
let fan: string;
let admin: string;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  simulator = new Simulator(db.pool, { intervalMs: 20 });
  app = createApp({ pool: db.pool, jwtSecret, simulator });
  const { rows } = await db.pool.query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ('fan@example.com', 'x', 'Fan', 'fan'), ('admin@example.com', 'x', 'Admin', 'admin')
     RETURNING id, role`,
  );
  const tokenFor = (role: string) => createToken(rows.find((row) => row.role === role).id, jwtSecret);
  fan = tokenFor("fan");
  admin = tokenFor("admin");
});

afterEach(() => simulator.stop());
afterAll(() => db?.close());

const simulate = (token: string, body?: object, id = "demo") =>
  request(app).post(`/api/matches/${id}/simulate`).set("Authorization", `Bearer ${token}`).send(body);

async function lastSeq(): Promise<number> {
  const { balls } = (await request(app).get("/api/matches/demo/balls")).body;
  return balls.at(-1)?.seq ?? 0;
}

test("only an admin can bowl a ball", async () => {
  const before = await lastSeq();
  expect((await request(app).post("/api/matches/demo/simulate")).status).toBe(401);
  expect((await simulate(fan)).status).toBe(403);
  expect(await lastSeq()).toBe(before);
});

test("an admin bowls one ball per call", async () => {
  for (const body of [undefined, {}]) {
    const before = await lastSeq();
    const res = await simulate(admin, body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ball: expect.objectContaining({ matchId: "demo", seq: before + 1 }) });
    expect(await lastSeq()).toBe(before + 1);
  }
});

test("nobody can stop the match, not even an admin", async () => {
  simulator.start();
  await simulate(admin, { action: "stop" });
  const before = await lastSeq();
  await expect.poll(lastSeq, { timeout: 5000 }).toBeGreaterThan(before + 2);
});

test("an unknown match gives 404", async () => {
  expect((await simulate(admin, undefined, "nope")).status).toBe(404);
});
