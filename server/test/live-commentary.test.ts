import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { templateLine } from "../src/ai/commentary.js";
import { migrate } from "../src/db/migrate.js";
import { insertBall, type Ball } from "../src/matches/balls.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
let messages: { type: string; seq?: number; ballSeq?: number; commentary?: string }[];
let socket: WebSocket;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
});
beforeEach(() => db.pool.query("DELETE FROM balls"));

afterEach(async () => {
  socket?.terminate();
  await live.simulator.stop();
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
});
afterAll(() => db?.close());

type BatchCommentate = (balls: Ball[]) => Promise<Map<number, string>>;

async function listen(
  commentate: (ball: Ball) => Promise<string>,
  intervalMs?: number,
  batch?: { commentateBatch: BatchCommentate; batchSize?: number; random?: () => number },
) {
  live = createLiveServer({ pool: db.pool, jwtSecret: "unused", commentate, intervalMs, ...batch });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
}

async function start(
  commentate: (ball: Ball) => Promise<string>,
  intervalMs?: number,
  batch?: { commentateBatch: BatchCommentate; batchSize?: number },
) {
  await listen(commentate, intervalMs, batch);
  const { port } = live.server.address() as AddressInfo;
  messages = [];
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket.once("open", resolve));
}

test("each ball gets one commentary line, sent after the ball and stored with it", async () => {
  await start(async (ball) => `Line for ball ${ball.seq}`);
  for (let i = 0; i < 3; i++) await live.simulator.step();

  await expect.poll(() => messages.filter((m) => m.type === "commentary")).toEqual([
    { type: "commentary", matchId: "demo", ballSeq: 1, commentary: "Line for ball 1" },
    { type: "commentary", matchId: "demo", ballSeq: 2, commentary: "Line for ball 2" },
    { type: "commentary", matchId: "demo", ballSeq: 3, commentary: "Line for ball 3" },
  ]);
  const first = (type: string, seq: number) =>
    messages.findIndex((m) => m.type === type && (m.seq ?? m.ballSeq) === seq);
  for (const seq of [1, 2, 3]) expect(first("ball", seq)).toBeLessThan(first("commentary", seq));

  const { balls } = (await request(live.server).get("/api/matches/demo/balls")).body;
  expect(balls.map((ball: Ball) => ball.commentary)).toEqual([
    "Line for ball 1",
    "Line for ball 2",
    "Line for ball 3",
  ]);
});

test("a commentator that never answers does not hold up the live feed", async () => {
  await start(() => new Promise(() => {}), 20);
  live.simulator.start();
  await expect.poll(() => messages.filter((m) => m.type === "ball").length, { timeout: 2000 })
    .toBeGreaterThanOrEqual(10);
  expect(messages.some((m) => m.type === "commentary")).toBe(false);
});

test("a ball nobody is watching gets the template line, without asking the commentator", async () => {
  const commentate = vi.fn(async () => "AI line");
  await listen(commentate);
  await live.simulator.step();

  const stored = async () => (await request(live.server).get("/api/matches/demo/balls")).body.balls;
  await expect.poll(async () => (await stored())[0]?.commentary).toBeTruthy();
  const [ball] = await stored();
  expect(ball.commentary).toBe(templateLine(ball));
  expect(commentate).not.toHaveBeenCalled();
});

const storedLines = async () =>
  ((await request(live.server).get("/api/matches/demo/balls")).body.balls as Ball[]).map((b) => b.commentary);

/** A stand-in batch commentator: an AI line for every ball it is given. */
function fakeBatch() {
  return vi.fn<BatchCommentate>(async (balls) => new Map(balls.map((b) => [b.seq, `AI line ${b.seq}`])));
}

test("balls nobody watches get the template at once, then AI lines written for them in one batch", async () => {
  const commentate = vi.fn(async () => "live AI line");
  const commentateBatch = fakeBatch();
  await listen(commentate, undefined, { commentateBatch, batchSize: 3 });
  for (let i = 0; i < 3; i++) await live.simulator.step();

  await expect.poll(storedLines).toEqual(["AI line 1", "AI line 2", "AI line 3"]);
  expect(commentateBatch).toHaveBeenCalledOnce();
  expect(commentateBatch.mock.calls[0]![0].map((b) => b.seq)).toEqual([1, 2, 3]);
  expect(commentate).not.toHaveBeenCalled();
});

test("a ball the batch couldn't write a line for keeps its template", async () => {
  const commentateBatch = vi.fn<BatchCommentate>(async () => new Map([[2, "AI line 2"]]));
  await listen(vi.fn(), undefined, { commentateBatch, batchSize: 2 });
  await live.simulator.step();
  await live.simulator.step();

  await expect.poll(async () => (await storedLines())[1]).toBe("AI line 2");
  const [first] = (await request(live.server).get("/api/matches/demo/balls")).body.balls as Ball[];
  expect(first!.commentary).toBe(templateLine(first!));
});

test("when a new innings starts, the last innings' unwatched balls are sent for their lines", async () => {
  // 59 dot balls of innings 1 already bowled: the next ball ends it.
  for (let i = 0; i < 59; i++) {
    await insertBall(db.pool, {
      matchId: "demo", seq: i + 1, innings: 1, over: Math.floor(i / 6) + 1, ball: (i % 6) + 1,
      batter: "Aarav Mehta", bowler: "Max Thornton", runs: 0, extraType: "none", wicket: false,
    });
  }
  const commentateBatch = fakeBatch();
  // Every ball a dot ball: a random wide or no-ball would not end the innings.
  await listen(vi.fn(), undefined, { commentateBatch, random: () => 0 });
  const last = await live.simulator.step();
  expect(last.innings).toBe(1);
  expect(commentateBatch).not.toHaveBeenCalled();

  const first = await live.simulator.step();
  expect(first.innings).toBe(2);
  await expect.poll(() => commentateBatch.mock.calls.length).toBe(1);
  expect(commentateBatch.mock.calls[0]![0].map((b) => b.seq)).toEqual([60]);
});

test("a watched ball whose live AI line fell back to the template is sent to the batch too", async () => {
  const commentateBatch = fakeBatch();
  await start(async (ball) => templateLine(ball), undefined, { commentateBatch, batchSize: 2 });
  await live.simulator.step();
  await live.simulator.step();

  await expect.poll(() => messages.filter((m) => m.type === "commentary").map((m) => m.commentary))
    .toContain("AI line 2");
  expect(commentateBatch.mock.calls[0]![0].map((b) => b.seq)).toEqual([1, 2]);
});
