import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { templateLine } from "../src/ai/commentary.js";
import { memoryLimits, type Limits } from "../src/chat/rate-limit.js";
import { migrate } from "../src/db/migrate.js";
import { insertBall, listBallsSince, setCommentary, type Ball } from "../src/matches/balls.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

type Batch = (balls: Ball[]) => Promise<Map<number, string>>;

let db: Awaited<ReturnType<typeof createTestDb>>;
let servers: ReturnType<typeof createLiveServer>[] = [];
let sockets: WebSocket[] = [];

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
});
beforeEach(() => db.pool.query("DELETE FROM balls"));
afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  for (const live of servers) {
    await live.hub.close();
    live.server.closeAllConnections();
    await new Promise((resolve) => live.server.close(resolve));
  }
  servers = [];
  sockets = [];
});
afterAll(() => db?.close());

/** Stores `count` dot balls of an innings, each with its built line, as balls nobody watched have. */
async function bowled(innings: number, count: number) {
  const { rows } = await db.pool.query("SELECT coalesce(max(seq), 0)::int AS seq FROM balls");
  for (let i = 0; i < count; i++) {
    const ball = await insertBall(db.pool, {
      matchId: "demo", seq: rows[0].seq + i + 1, innings, over: Math.floor(i / 6) + 1, ball: (i % 6) + 1,
      batter: "Aarav Mehta", bowler: "Max Thornton", runs: 0, extraType: "none", wicket: false,
    });
    await setCommentary(db.pool, "demo", ball.seq, templateLine(ball));
  }
}

/** A stand-in AI that writes a line for every ball it is given. */
const writes = () => vi.fn<Batch>(async (balls) => new Map(balls.map((b) => [b.seq, `AI line ${b.seq}`])));

async function serve(commentate: Batch, { limits, ...timing }: { limits?: Limits; retryMs?: number; checkMs?: number } = {}) {
  const live = createLiveServer({ pool: db.pool, jwtSecret: "unused", limits, catchUp: { commentate, ...timing } });
  servers.push(live);
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
  return live;
}

/** Opens the match, as the app does, and collects the commentary lines that arrive. */
async function openMatch(live: ReturnType<typeof createLiveServer>) {
  const lines: number[] = [];
  const socket = new WebSocket(`ws://127.0.0.1:${(live.server.address() as AddressInfo).port}/ws?matchId=demo`);
  sockets.push(socket);
  socket.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if (message.type === "commentary") lines.push(message.ballSeq);
  });
  await new Promise((resolve) => socket.once("open", resolve));
  return lines;
}

const asked = (commentate: ReturnType<typeof writes>) => commentate.mock.calls.map(([balls]) => balls.map((b) => b.seq));
const stored = async () => (await listBallsSince(db.pool, "demo", 0)).map((b) => b.commentary);
const quiet = () => new Promise((resolve) => setTimeout(resolve, 150));

test("opening the match gets AI lines for the balls on screen, newest first, a few at a time", async () => {
  await bowled(1, 2); // An older match, which the app doesn't load: seq 1 and 2.
  await bowled(3, 3); // The previous match: 3 to 5, then 6 and 7.
  await bowled(4, 2);
  await bowled(5, 25); // The match being played: 8 to 32.
  const commentate = writes();
  const lines = await openMatch(await serve(commentate));

  await expect.poll(() => lines.length).toBe(30);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  expect(asked(commentate)).toEqual([range(13, 32), range(8, 12), [6, 7], [3, 4, 5]]);
  const all = await stored();
  expect(all.slice(2)).toEqual(range(3, 32).map((seq) => `AI line ${seq}`));
  expect(all[0]).not.toContain("AI line");
});

test("balls that already have an AI line, or whose line is still coming, are left alone", async () => {
  await bowled(1, 4);
  await setCommentary(db.pool, "demo", 2, "Max Thornton wins that battle.");
  await db.pool.query("UPDATE balls SET commentary = NULL WHERE seq = 4");
  const commentate = writes();
  await openMatch(await serve(commentate));

  await expect.poll(() => asked(commentate)).toEqual([[1, 3]]);
  await expect.poll(stored).toEqual(["AI line 1", "Max Thornton wins that battle.", "AI line 3", null]);
});

test("while nobody opens the match, nothing is asked for", async () => {
  await bowled(1, 3);
  const commentate = writes();
  await serve(commentate);
  await quiet();
  expect(commentate).not.toHaveBeenCalled();
});

test("when the AI gives nothing, an innings is not asked for again until the wait is over, on any instance", async () => {
  await bowled(1, 3);
  const limits = memoryLimits(); // Shared by both instances, as Redis is.
  const commentate = vi.fn<Batch>(async () => new Map());
  const timing = { limits, retryMs: 600, checkMs: 0 };
  const one = await serve(commentate, timing);
  const two = await serve(commentate, timing);

  await openMatch(one);
  await expect.poll(() => commentate.mock.calls.length).toBe(1);
  await openMatch(one);
  await openMatch(two);
  await quiet();
  expect(commentate).toHaveBeenCalledTimes(1);

  await new Promise((resolve) => setTimeout(resolve, 600));
  await openMatch(two);
  await expect.poll(() => commentate.mock.calls.length).toBe(2);
});

test("however many fans open the match, the balls are looked at once in a while", async () => {
  await bowled(1, 3);
  const commentate = vi.fn<Batch>(async () => new Map()); // Nothing written, so each look would ask again.
  const live = await serve(commentate, { retryMs: 0 });
  for (let i = 0; i < 5; i++) await openMatch(live);
  await quiet();
  expect(commentate).toHaveBeenCalledTimes(1);
});

test("a ball that got its line on opening is not sent again with its innings' batch", async () => {
  const commentateBatch = writes();
  const live = createLiveServer({
    pool: db.pool, jwtSecret: "unused", commentateBatch, batchSize: 3, catchUp: { commentate: writes() },
    commentate: async (ball) => templateLine(ball), // The live AI is down, so watched balls wait for a batch too.
  });
  servers.push(live);
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
  await live.simulator.step();
  await live.simulator.step();
  await expect.poll(async () => (await stored()).filter(Boolean).length).toBe(2);
  await openMatch(live);
  await expect.poll(stored).toEqual(["AI line 1", "AI line 2"]);

  for (let i = 0; i < 3; i++) await live.simulator.step();
  await expect.poll(() => asked(commentateBatch)).toEqual([[3, 4, 5]]);
});
