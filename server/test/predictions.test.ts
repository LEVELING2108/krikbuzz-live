import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createToken } from "../src/auth/tokens.js";
import { migrate } from "../src/db/migrate.js";
import { scoreFinishedOvers } from "../src/predictions/scoring.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";

let db: Awaited<ReturnType<typeof createTestDb>>;
let app: Express;
let fan: string;
let otherFan: string;
let admin: string;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  app = createApp({ pool: db.pool, jwtSecret, simulator: new Simulator(db.pool) });
  const { rows } = await db.pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES
       ('fan@example.com', 'x', 'Fan', 'fan'),
       ('other@example.com', 'x', 'Other', 'fan'),
       ('admin@example.com', 'x', 'Admin', 'admin')
     RETURNING id`,
  );
  [fan, otherFan, admin] = rows.map((row) => createToken(row.id, jwtSecret)) as [string, string, string];
});

beforeEach(() => db.pool.query("DELETE FROM predictions; DELETE FROM balls"));
afterAll(() => db?.close());

/** Stores a ball, as if it had just been bowled. */
let seq = 0;
function bowled(innings: number, over: number, extraType = "none") {
  return db.pool.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type)
     VALUES ('demo', $1, $2, $3, 1, 'Batter', 'Bowler', 1, $4)`,
    [++seq, innings, over, extraType],
  );
}

const predict = (token: string | null, body: object, matchId = "demo") => {
  const req = request(app).post(`/api/matches/${matchId}/predictions`);
  return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(body);
};

test("a fan can predict the next over", async () => {
  await bowled(1, 3);
  const res = await predict(fan, { innings: 1, over: 4, bucket: "6-10" });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({
    prediction: { matchId: "demo", innings: 1, over: 4, bucket: "6-10", points: null },
  });
});

test("an over is locked once its first ball is bowled, even a wide", async () => {
  await bowled(1, 4, "wide");
  const res = await predict(fan, { innings: 1, over: 4, bucket: "0-5" });
  expect(res.status).toBe(409);
  expect(res.body).toEqual({ error: "Predictions for this over are closed" });
});

test("earlier overs and innings are locked too", async () => {
  await bowled(2, 1);
  for (const [innings, over] of [[1, 10], [1, 5], [2, 1]]) {
    expect((await predict(fan, { innings, over, bucket: "0-5" })).status).toBe(409);
  }
  expect((await predict(fan, { innings: 2, over: 2, bucket: "0-5" })).status).toBe(201);
});

test("a fan gets one prediction per over, and cannot change it", async () => {
  const body = { innings: 1, over: 1, bucket: "0-5" };
  expect((await predict(fan, body)).status).toBe(201);
  const again = await predict(fan, { ...body, bucket: "11+" });
  expect(again.status).toBe(409);
  expect(again.body).toEqual({ error: "You have already predicted this over" });
  // Other fans and other overs are unaffected.
  expect((await predict(otherFan, body)).status).toBe(201);
  expect((await predict(fan, { ...body, over: 2 })).status).toBe(201);
});

test("two predictions for the same over at the same moment: exactly one is accepted", async () => {
  const body = { innings: 1, over: 1, bucket: "6-10" };
  const results = await Promise.all(Array.from({ length: 5 }, () => predict(fan, body)));
  expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409, 409, 409]);
});

test("predicting needs a fan's login", async () => {
  const body = { innings: 1, over: 1, bucket: "0-5" };
  expect((await predict(null, body)).status).toBe(401);
  expect((await predict(admin, body)).status).toBe(403);
});

test.each([
  ["a bucket outside the brief's three", { innings: 1, over: 1, bucket: "5-10" }],
  ["a bucket with spaces", { innings: 1, over: 1, bucket: " 0-5" }],
  ["no bucket", { innings: 1, over: 1 }],
  ["over as text", { innings: 1, over: "1", bucket: "0-5" }],
  ["a fractional over", { innings: 1, over: 1.5, bucket: "0-5" }],
  ["over 0", { innings: 1, over: 0, bucket: "0-5" }],
  ["over 21", { innings: 1, over: 21, bucket: "0-5" }],
  ["innings 0", { innings: 0, over: 1, bucket: "0-5" }],
  ["no body", undefined],
])("%s is rejected with 400", async (_label, body) => {
  const res = await predict(fan, body ?? {});
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: expect.any(String) });
});

test("only the current and next innings can be predicted", async () => {
  await bowled(3, 20);
  expect((await predict(fan, { innings: 4, over: 1, bucket: "0-5" })).status).toBe(201);
  expect((await predict(fan, { innings: 5, over: 1, bucket: "0-5" })).status).toBe(400);
});

test("before the first ball, the first two innings are open", async () => {
  expect((await predict(fan, { innings: 1, over: 1, bucket: "0-5" })).status).toBe(201);
  expect((await predict(fan, { innings: 2, over: 1, bucket: "0-5" })).status).toBe(201);
  expect((await predict(fan, { innings: 3, over: 1, bucket: "0-5" })).status).toBe(400);
});

test("an unknown match gives 404", async () => {
  expect((await predict(fan, { innings: 1, over: 1, bucket: "0-5" }, "nope")).status).toBe(404);
});

const myPredictions = (token: string | null, matchId = "demo") => {
  const req = request(app).get(`/api/matches/${matchId}/predictions`);
  return token ? req.set("Authorization", `Bearer ${token}`) : req;
};

test("seeing your own predictions needs a login", async () => {
  expect((await myPredictions(null)).status).toBe(401);
  expect((await myPredictions(fan, "nope")).status).toBe(404);
});

test("a fan sees only their own predictions, newest first, with points once the over is scored", async () => {
  await predict(fan, { innings: 1, over: 2, bucket: "0-5" });
  await predict(fan, { innings: 1, over: 3, bucket: "11+" });
  await predict(otherFan, { innings: 1, over: 2, bucket: "6-10" });

  const before = await myPredictions(fan);
  expect(before.status).toBe(200);
  expect(before.body).toEqual({
    predictions: [
      { matchId: "demo", innings: 1, over: 3, bucket: "11+", points: null },
      { matchId: "demo", innings: 1, over: 2, bucket: "0-5", points: null },
    ],
  });

  // Over 2 is one ball of 1 run, finished once over 3 starts: "0-5" was right.
  await bowled(1, 2);
  await bowled(1, 3);
  await scoreFinishedOvers(db.pool, "demo");
  const after = await myPredictions(fan);
  expect(after.body.predictions.map((p: { over: number; points: number | null }) => [p.over, p.points]))
    .toEqual([[3, null], [2, 10]]);
});
