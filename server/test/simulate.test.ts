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
  const { rows } = await db.pool.query("SELECT coalesce(max(seq), 0) AS seq FROM balls");
  return rows[0].seq;
}

test("only an admin can control the simulator", async () => {
  const before = await lastSeq();
  expect((await request(app).post("/api/matches/demo/simulate")).status).toBe(401);
  for (const action of ["start", "stop", "step", "nonsense", undefined]) {
    expect((await simulate(fan, { action })).status).toBe(403);
  }
  expect(simulator.isRunning).toBe(false);
  expect(await lastSeq()).toBe(before);
});

test("an admin with no body, or with step, bowls one ball", async () => {
  for (const body of [undefined, {}, { action: "step" }]) {
    const before = await lastSeq();
    const res = await simulate(admin, body);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ running: false, ball: { matchId: "demo", seq: before + 1 } });
    expect(await lastSeq()).toBe(before + 1);
  }
});

test("an admin can start and stop the match", async () => {
  const before = await lastSeq();
  expect((await simulate(admin, { action: "start" })).body).toEqual({ running: true });
  await expect.poll(lastSeq, { timeout: 5000 }).toBeGreaterThan(before + 2);

  expect((await simulate(admin, { action: "stop" })).body).toEqual({ running: false });
  const stoppedAt = await lastSeq();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(await lastSeq()).toBe(stoppedAt);
});

test("an unknown action gets 400 and an unknown match 404", async () => {
  expect((await simulate(admin, { action: "pause" })).status).toBe(400);
  expect((await simulate(admin, { action: "step" }, "nope")).status).toBe(404);
});
