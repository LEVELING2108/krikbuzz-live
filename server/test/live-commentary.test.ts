import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { templateLine } from "../src/ai/commentary.js";
import { migrate } from "../src/db/migrate.js";
import type { Ball } from "../src/matches/balls.js";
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

async function listen(commentate: (ball: Ball) => Promise<string>, intervalMs?: number) {
  live = createLiveServer({ pool: db.pool, jwtSecret: "unused", commentate, intervalMs });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
}

async function start(commentate: (ball: Ball) => Promise<string>, intervalMs?: number) {
  await listen(commentate, intervalMs);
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
