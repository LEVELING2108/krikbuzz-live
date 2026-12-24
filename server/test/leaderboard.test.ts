import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { WebSocket } from "ws";
import { createToken } from "../src/auth/tokens.js";
import { migrate } from "../src/db/migrate.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";
// Simulator outcomes picked by a fixed random number.
const ONE_RUN = () => 0.4;
const WICKET = () => 0.92;

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
const tokens: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  const { rows } = await db.pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES
       ('asha@example.com', 'x', 'Asha', 'fan'), ('bilal@example.com', 'x', 'Bilal', 'fan'),
       ('chen@example.com', 'x', 'Chen', 'fan'), ('dev@example.com', 'x', 'Dev', 'fan')
     RETURNING id, name`,
  );
  for (const row of rows) tokens[row.name] = createToken(row.id, jwtSecret);
});

beforeEach(() => db.pool.query("DELETE FROM predictions; DELETE FROM balls"));

afterEach(async () => {
  await live.simulator.stop();
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
});

afterAll(() => db?.close());

async function start(random: () => number) {
  live = createLiveServer({ pool: db.pool, jwtSecret, random });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
}

const bowl = async (count: number) => {
  for (let i = 0; i < count; i++) await live.simulator.step();
};

async function predict(name: string, innings: number, over: number, bucket: string) {
  const res = await request(live.server)
    .post("/api/matches/demo/predictions")
    .set("Authorization", `Bearer ${tokens[name]}`)
    .send({ innings, over, bucket });
  expect(res.status).toBe(201);
}

const leaderboard = async () =>
  (await request(live.server).get("/api/matches/demo/leaderboard")).body.leaderboard as {
    rank: number;
    name: string;
    points: number;
    correct: number;
  }[];

const table = async () => (await leaderboard()).map(({ rank, name, points }) => [rank, name, points]);

test("an over is scored when it ends: 10 for the right bucket, 3 for a bucket either side", async () => {
  await start(ONE_RUN); // Six singles: an over of 6 runs, in the 6-10 bucket.
  await predict("Asha", 1, 1, "6-10");
  await predict("Bilal", 1, 1, "11+");
  await predict("Chen", 1, 1, "0-5");

  await bowl(5);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await leaderboard()).every((row) => row.points === 0)).toBe(true);

  await bowl(1);
  await expect.poll(table).toEqual([
    [1, "Asha", 10],
    [2, "Bilal", 3],
    [2, "Chen", 3],
  ]);
});

test("points add up across overs, and tied fans share a rank", async () => {
  await start(ONE_RUN);
  await predict("Asha", 1, 1, "6-10");
  await predict("Asha", 1, 2, "11+");
  await predict("Bilal", 1, 1, "6-10");
  await predict("Bilal", 1, 2, "11+");
  await predict("Chen", 1, 2, "6-10");
  await predict("Dev", 1, 2, "0-5");
  await bowl(12);
  await expect.poll(table).toEqual([
    [1, "Asha", 13],
    [1, "Bilal", 13],
    [3, "Chen", 10],
    [4, "Dev", 3],
  ]);
});

test("an over cut short by the end of the innings is scored on the runs it got", async () => {
  await start(WICKET); // Ten wickets in ten balls: the innings ends 4 balls into over 2.
  await predict("Asha", 1, 2, "0-5");
  await predict("Bilal", 1, 3, "0-5"); // Never bowled.
  await bowl(10);
  await expect.poll(table).toEqual([
    [1, "Asha", 10],
    [2, "Bilal", 0],
  ]);
  const { rows } = await db.pool.query("SELECT over, points FROM predictions ORDER BY over");
  expect(rows).toEqual([{ over: 2, points: 10 }, { over: 3, points: null }]);
});

test("the leaderboard of an unknown match gives 404", async () => {
  await start(ONE_RUN);
  expect((await request(live.server).get("/api/matches/nope/leaderboard")).status).toBe(404);
});

test("fans watching the match get the new leaderboard when an over is scored", async () => {
  await start(ONE_RUN);
  await predict("Asha", 1, 1, "6-10");
  const { port } = live.server.address() as AddressInfo;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  const messages: { type: string; leaderboard?: unknown }[] = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket.once("open", resolve));

  await bowl(5);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(messages.filter((m) => m.type === "leaderboard")).toEqual([]);

  await bowl(1);
  await expect
    .poll(() => messages.find((m) => m.type === "leaderboard"))
    .toEqual({
      type: "leaderboard",
      matchId: "demo",
      leaderboard: [{ rank: 1, userId: expect.any(Number), name: "Asha", points: 10, correct: 1 }],
    });
  expect(messages.filter((m) => m.type === "ball")).toHaveLength(6);
  socket.terminate();
});

test("each fan's row counts their correct picks: the ones that scored 10", async () => {
  await start(ONE_RUN); // Every over makes 6 runs, in the 6-10 bucket.
  await predict("Asha", 1, 1, "6-10");
  await predict("Asha", 1, 2, "6-10");
  await predict("Bilal", 1, 1, "6-10");
  await predict("Bilal", 1, 2, "11+");
  await predict("Chen", 1, 2, "0-5");
  await predict("Dev", 1, 3, "6-10"); // Not bowled yet: no points, nothing correct.
  await bowl(12);
  await expect.poll(async () => (await leaderboard()).map(({ name, points, correct }) => [name, points, correct]))
    .toEqual([
      ["Asha", 20, 2],
      ["Bilal", 13, 1],
      ["Chen", 3, 0],
      ["Dev", 0, 0],
    ]);
});
