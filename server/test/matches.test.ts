import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { listBallsSince } from "../src/matches/balls.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let app: Express;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  app = createApp({ pool: db.pool, jwtSecret: "unused", simulator: new Simulator(db.pool) });
  await db.pool.query(
    "INSERT INTO matches (id, team_a, team_b, status) VALUES ('other', 'England', 'Pakistan', 'live'), ('empty', 'Nepal', 'Ireland', 'upcoming')",
  );
  // Inserted out of order, and past 9, so text sorting or insertion order would show up.
  for (const [matchId, seq] of [["demo", 10], ["demo", 2], ["demo", 1], ["demo", 9], ["other", 3]]) {
    await db.pool.query(
      `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type)
       VALUES ($1, $2, 1, 0, 1, 'Batter', 'Bowler', 1, 'wide')`,
      [matchId, seq],
    );
  }
});

afterAll(() => db?.close());

const getBalls = (path: string) => request(app).get(`/api/matches/${path}`);
const seqs = async (path: string) =>
  (await getBalls(path)).body.balls.map((ball: { seq: number }) => ball.seq);

test("GET /api/matches lists the matches, demo included", async () => {
  const res = await request(app).get("/api/matches");
  expect(res.status).toBe(200);
  expect(res.body.matches).toHaveLength(3);
  expect(res.body.matches).toContainEqual({
    id: "demo",
    teamA: "India",
    teamB: "Australia",
    status: "live",
    score: expect.any(Object),
    recentSince: expect.any(Number),
  });
});

test("each match carries the score of its current innings", async () => {
  await db.pool.query("INSERT INTO matches (id, team_a, team_b, status) VALUES ('scored', 'A', 'B', 'live')");
  const balls = [
    [1, 1, 6, "none", false], // An earlier innings, which must not count.
    [2, 2, 4, "none", false],
    [3, 2, 1, "wide", false],
    [4, 2, 0, "none", true],
  ];
  for (const [seq, innings, runs, extraType, wicket] of balls) {
    await db.pool.query(
      `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type, wicket)
       VALUES ('scored', $1, $2, 1, 1, 'Batter', 'Bowler', $3, $4, $5)`,
      [seq, innings, runs, extraType, wicket],
    );
  }
  const { matches } = (await request(app).get("/api/matches")).body;
  const score = (id: string) => matches.find((match: { id: string }) => match.id === id).score;
  // 5 runs from 2 legal balls is 15 an over.
  expect(score("scored")).toEqual({ innings: 2, runs: 5, wickets: 1, overs: "0.2", runRate: 15 });
  expect(score("empty")).toEqual({ innings: 1, runs: 0, wickets: 0, overs: "0.0", runRate: 0 });
  await db.pool.query("DELETE FROM balls WHERE match_id = 'scored'");
  await db.pool.query("DELETE FROM matches WHERE id = 'scored'");
});

test("balls come back with every field", async () => {
  const res = await getBalls("demo/balls?since=9");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    balls: [
      {
        matchId: "demo",
        seq: 10,
        innings: 1,
        over: 0,
        ball: 1,
        batter: "Batter",
        bowler: "Bowler",
        runs: 1,
        extraType: "wide",
        wicket: false,
        commentary: null,
        createdAt: expect.any(String),
      },
    ],
  });
});

test("since returns only later balls of that match, in seq order", async () => {
  expect(await seqs("demo/balls")).toEqual([1, 2, 9, 10]);
  expect(await seqs("demo/balls?since=0")).toEqual([1, 2, 9, 10]);
  expect(await seqs("demo/balls?since=1")).toEqual([2, 9, 10]);
  expect(await seqs("demo/balls?since=5")).toEqual([9, 10]);
});

test("a since at or past the last ball gives an empty list", async () => {
  expect(await seqs("demo/balls?since=10")).toEqual([]);
  expect(await seqs("demo/balls?since=99999999999999999999")).toEqual([]);
  expect(await seqs("empty/balls")).toEqual([]);
});

test.each(["abc", "-1", "1.5", "", "1&since=2"])("since=%s is rejected with 400", async (since) => {
  const res = await getBalls(`demo/balls?since=${since}`);
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: expect.any(String) });
});

test("an unknown match gives 404", async () => {
  expect((await getBalls("nope/balls")).status).toBe(404);
});

test("a long history is sent in chunks, with every ball in order and nothing changed", async () => {
  await db.pool.query("INSERT INTO matches (id, team_a, team_b, status) VALUES ('long', 'India', 'Australia', 'live')");
  // More than two chunks' worth, so chunk edges show up if a ball is lost or repeated.
  await db.pool.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type, commentary)
     SELECT 'long', n, 1, 1, 1, 'Batter', 'Bowler', n % 7, 'none', 'Line ' || n FROM generate_series(1, 2500) AS n`,
  );

  const res = await getBalls("long/balls?since=0");
  expect(res.status).toBe(200);
  expect(res.headers["content-type"]).toMatch(/^application\/json/);
  expect(res.headers["transfer-encoding"]).toBe("chunked");
  expect(res.body.balls.map((ball: { seq: number }) => ball.seq)).toEqual(
    Array.from({ length: 2500 }, (_, i) => i + 1),
  );
  // Each ball is exactly what the database query gives.
  const expected = JSON.parse(JSON.stringify(await listBallsSince(db.pool, "long", 0)));
  expect(res.body.balls).toEqual(expected);

  expect(await seqs("long/balls?since=1200")).toEqual(Array.from({ length: 1300 }, (_, i) => i + 1201));
});

test("recentSince is the since that gets the previous match and the current one", async () => {
  await db.pool.query("INSERT INTO matches (id, team_a, team_b, status) VALUES ('recent', 'A', 'B', 'live')");
  const recentSince = async () =>
    (await request(app).get("/api/matches")).body.matches.find((m: { id: string }) => m.id === "recent").recentSince;
  const bowl = (seq: number, innings: number) =>
    db.pool.query(
      `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type)
       VALUES ('recent', $1, $2, 1, 1, 'Batter', 'Bowler', 1, 'none')`,
      [seq, innings],
    );

  expect(await recentSince()).toBe(0); // No balls yet.
  await bowl(1, 1);
  await bowl(2, 1);
  await bowl(3, 2);
  expect(await recentSince()).toBe(0); // The first match: there is no previous one.
  await bowl(4, 2);
  await bowl(5, 3); // The second match starts at seq 5.
  await bowl(6, 3);
  await bowl(7, 4);
  expect(await recentSince()).toBe(0); // Matches one and two.
  await bowl(8, 5); // The third match: the previous one started at seq 5.
  expect(await recentSince()).toBe(4);
  expect(await seqs("recent/balls?since=4")).toEqual([5, 6, 7, 8]);
});
