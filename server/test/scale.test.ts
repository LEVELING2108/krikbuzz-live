import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { createToken } from "../src/auth/tokens.js";
import { memoryLimits } from "../src/chat/rate-limit.js";
import { migrate } from "../src/db/migrate.js";
import { memoryNetwork } from "../src/live/bus.js";
import { memoryLocks, runWhileLeader } from "../src/live/leader.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

// G1: the hub on 2 instances. Here both run in this process and share an in-memory stand-in for
// Redis pub/sub; test/redis.test.ts checks the Redis version against a real local Redis.

let db: Awaited<ReturnType<typeof createTestDb>>;
let servers: ReturnType<typeof createLiveServer>[] = [];
let sockets: WebSocket[] = [];
let fanToken: string;
const jwtSecret = "test-only-value-that-is-long-enough";

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  const { rows } = await db.pool.query(
    "INSERT INTO users (email, password_hash, name, role) VALUES ('asha@example.com', 'x', 'Asha', 'fan') RETURNING id",
  );
  fanToken = createToken(rows[0].id, jwtSecret);
});
beforeEach(async () => {
  await db.pool.query("DELETE FROM balls");
  await db.pool.query("DELETE FROM chat_messages");
});
afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  for (const live of servers) {
    await live.simulator.stop();
    await live.hub.close();
    live.server.closeAllConnections();
    await new Promise((resolve) => live.server.close(resolve));
  }
  servers = [];
  sockets = [];
});
afterAll(() => db?.close());

/** Starts two servers that share one bus, as two instances share Redis. */
async function twoServers(extra: Partial<Parameters<typeof createLiveServer>[0]> = {}) {
  const network = memoryNetwork();
  const limits = memoryLimits();
  for (let i = 0; i < 2; i++) {
    const live = createLiveServer({ pool: db.pool, jwtSecret, random: () => 0, bus: network(), limits, ...extra });
    await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
    servers.push(live);
  }
  return servers as [ReturnType<typeof createLiveServer>, ReturnType<typeof createLiveServer>];
}

/** A fan of the demo match on the given server, collecting every message it gets. */
async function fanOn(live: ReturnType<typeof createLiveServer>, since?: number) {
  const { port } = live.server.address() as AddressInfo;
  const query = since === undefined ? "" : `&since=${since}`;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo${query}`);
  sockets.push(socket);
  const messages: { type: string; seq?: number; [field: string]: unknown }[] = [];
  socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket.once("open", resolve));
  return messages;
}

const seqs = (messages: { type: string; seq?: number }[]) => messages.filter((m) => m.type === "ball").map((m) => m.seq);

test("a fan on the other instance gets every ball, in order, as it is bowled", async () => {
  const [bowler, other] = await twoServers();
  const here = await fanOn(bowler, 0);
  const there = await fanOn(other, 0);
  for (let i = 0; i < 3; i++) await bowler.simulator.step();

  await expect.poll(() => seqs(there)).toEqual([1, 2, 3]);
  expect(seqs(here)).toEqual([1, 2, 3]);
});

test("chat sent to one instance, and commentary written on another, reach fans of both", async () => {
  const [first, second] = await twoServers();
  const there = await fanOn(second);
  const sent = await request(first.server).post("/api/matches/demo/chat")
    .set("Authorization", `Bearer ${fanToken}`).send({ text: "What a game" });
  expect(sent.status).toBe(201);
  await first.simulator.step();

  await expect.poll(() => there.map((m) => m.type)).toEqual(expect.arrayContaining(["chat", "ball", "commentary"]));
  expect(there.find((m) => m.type === "chat")).toMatchObject({ message: { text: "What a game" } });
});

test("the chat limit counts a fan's messages on every instance together", async () => {
  const [first, second] = await twoServers();
  const say = (live: ReturnType<typeof createLiveServer>, n: number) =>
    request(live.server).post("/api/matches/demo/chat").set("Authorization", `Bearer ${fanToken}`).send({ text: `Hi ${n}` });
  const statuses = [];
  // Alternating, as a load balancer might send them: 3 to one instance, 3 to the other.
  for (let n = 1; n <= 6; n++) statuses.push((await say(n % 2 ? first : second, n)).status);
  expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
});

test("only one instance bowls at a time, and the other takes over when it goes", async () => {
  const [first, second] = await twoServers();
  const locks = memoryLocks();
  const timing = { ttlMs: 300, renewMs: 50 };
  const leaders = [first, second].map((live) => runWhileLeader(live.simulator, locks(timing), timing));
  await expect.poll(() => [first, second].filter((live) => live.simulator.isRunning).length).toBe(1);
  // Stays one while the leader keeps renewing.
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect([first, second].filter((live) => live.simulator.isRunning)).toHaveLength(1);

  const [leading, waitingIndex] = first.simulator.isRunning ? [0, 1] : [1, 0];
  await leaders[leading]!.stop();
  await expect.poll(() => [first, second][waitingIndex]!.simulator.isRunning, { timeout: 2000 }).toBe(true);
  await leaders[waitingIndex]!.stop();
});

test("a ball gets its live AI line when its only fans are on the other instance", async () => {
  const commentate = vi.fn(async () => "Mehta takes a single.");
  const [bowler, other] = await twoServers({ commentate, presenceMs: 30 });
  const there = await fanOn(other);
  // Long enough for the other instance to say it has fans of the match.
  await new Promise((resolve) => setTimeout(resolve, 150));
  await bowler.simulator.step();

  await expect.poll(() => there.find((m) => m.type === "commentary")?.commentary).toBe("Mehta takes a single.");
  expect(commentate).toHaveBeenCalledOnce();
});

test("each instance names itself on API responses and WebSocket connections", async () => {
  const live = createLiveServer({ pool: db.pool, jwtSecret, instance: "worker-7" });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
  servers.push(live);
  expect((await request(live.server).get("/api/health")).headers["x-instance"]).toBe("worker-7");

  const { port } = live.server.address() as AddressInfo;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  sockets.push(socket);
  const upgrade = await new Promise<import("node:http").IncomingMessage>((resolve) => socket.once("upgrade", resolve));
  expect(upgrade.headers["x-instance"]).toBe("worker-7");
});
