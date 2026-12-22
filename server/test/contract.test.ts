import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { WebSocket } from "ws";
import { migrate } from "../src/db/migrate.js";
import { seedUsers } from "../src/db/seed.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

// Checks the paths, fields and values the brief fixes, on a running server with a live match.

const passwords = { admin: "admin-pass-1", fan: "fan-pass-1" };

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
let host: string;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  await seedUsers(db.pool, passwords);
  live = createLiveServer({ pool: db.pool, jwtSecret: "test-only-value-long-enough", intervalMs: 50 });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
  host = `127.0.0.1:${(live.server.address() as AddressInfo).port}`;
  live.simulator.start();
});

afterAll(async () => {
  await live?.simulator.stop();
  await live?.hub.close();
  live?.server.closeAllConnections();
  live?.server.close();
  await db?.close();
});

async function call(method: string, path: string, body?: object, token?: string) {
  const res = await fetch(`http://${host}${path}`, {
    method,
    headers: {
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const login = async (email: string, password: string): Promise<string> =>
  (await call("POST", "/api/auth/login", { email, password })).body.token;

/** The first `count` ball messages from /ws. Other updates, such as chat, are skipped. */
function listen(query: string, count: number): Promise<Record<string, unknown>[]> {
  return new Promise((resolve, reject) => {
    const messages: Record<string, unknown>[] = [];
    const socket = new WebSocket(`ws://${host}/ws?${query}`);
    socket.on("error", reject);
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type !== "ball") return;
      messages.push(message);
      if (messages.length !== count) return;
      socket.terminate();
      resolve(messages.slice()); // More may already have arrived.
    });
  });
}

test("GET /api/health", async () => {
  expect(await call("GET", "/api/health")).toEqual({ status: 200, body: { status: "ok" } });
});

test("POST /api/auth/signup, then POST /api/auth/login", async () => {
  const account = { email: "contract@example.com", password: "long-enough", name: "Contract Fan" };
  const user = { id: expect.any(Number), email: account.email, name: account.name, role: "fan" };

  const signup = await call("POST", "/api/auth/signup", account);
  expect(signup).toEqual({ status: 201, body: { token: expect.any(String), user } });

  const { email, password } = account;
  const again = await call("POST", "/api/auth/login", { email, password });
  expect(again).toEqual({ status: 200, body: { token: expect.any(String), user } });
});

test("GET /api/matches includes the live demo match", async () => {
  const { status, body } = await call("GET", "/api/matches");
  expect(status).toBe(200);
  expect(body.matches).toContainEqual(expect.objectContaining({ id: "demo", status: "live" }));
});

test("GET /api/matches/:id/balls?since=<seq> returns every ball after seq", async () => {
  await listen("matchId=demo&since=0", 6);
  const { status, body } = await call("GET", "/api/matches/demo/balls?since=3");
  expect(status).toBe(200);
  expect(body.balls.slice(0, 3).map((ball: { seq: number }) => ball.seq)).toEqual([4, 5, 6]);
});

test("/ws?matchId=<id>&since=<seq> sends balls with an increasing integer seq, and only balls carry a seq", async () => {
  const everything: Record<string, unknown>[] = [];
  const raw = new WebSocket(`ws://${host}/ws?matchId=demo&since=2`);
  raw.on("message", (data) => everything.push(JSON.parse(data.toString())));
  const messages = await listen("matchId=demo&since=2", 10);
  expect(messages.every((message) => message.type === "ball")).toBe(true);
  expect(messages.map((message) => message.seq)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  await expect.poll(() => everything.filter((m) => m.type === "commentary").length).toBeGreaterThan(0);
  raw.terminate();
  // Whatever else arrives, seq only appears on balls, and only ever goes up.
  const seqs = everything.filter((m) => "seq" in m);
  expect(seqs.every((m) => m.type === "ball")).toBe(true);
  expect(seqs.map((m) => m.seq)).toEqual([...seqs.map((m) => m.seq as number)].sort((a, b) => a - b));
});

test("the WebSocket and the balls endpoint describe a ball the same way", async () => {
  const [{ type, ...sent }] = (await listen("matchId=demo&since=0", 1)) as [Record<string, unknown>];
  const { body } = await call("GET", "/api/matches/demo/balls?since=0");
  expect(type).toBe("ball");
  expect(sent).toEqual(body.balls[0]);
});

test("POST /api/matches/:id/simulate is admin only", async () => {
  const path = "/api/matches/demo/simulate";
  const fan = await login("fan1@example.com", passwords.fan);
  const admin = await login("admin@example.com", passwords.admin);
  expect((await call("POST", path)).status).toBe(401);
  expect((await call("POST", path, undefined, fan)).status).toBe(403);
  expect((await call("POST", path, undefined, admin)).status).toBe(200);
});

test("POST /api/matches/:id/predictions {innings, over, bucket} takes 0-5, 6-10 or 11+", async () => {
  const fan = await login("fan2@example.com", passwords.fan);
  const path = "/api/matches/demo/predictions";
  const [last] = (await listen("matchId=demo", 1)) as [{ innings: number }];
  // Late overs of the next innings, which are seconds away even at test speed.
  const innings = last.innings + 1;
  const buckets = ["0-5", "6-10", "11+"];
  for (const [i, bucket] of buckets.entries()) {
    expect((await call("POST", path, { innings, over: 18 + i, bucket }, fan)).status).toBe(201);
  }
  expect((await call("POST", path, { innings, over: 17, bucket: "12+" }, fan)).status).toBe(400);
  expect((await call("POST", path, { innings, over: 18, bucket: "0-5" }, fan)).status).toBe(409);
});

test("GET /api/matches/:id/leaderboard", async () => {
  const { status, body } = await call("GET", "/api/matches/demo/leaderboard");
  expect(status).toBe(200);
  expect(Array.isArray(body.leaderboard)).toBe(true);
});

test("POST /api/matches/:id/chat {text}", async () => {
  const fan = await login("fan1@example.com", passwords.fan);
  const res = await call("POST", "/api/matches/demo/chat", { text: "Contract check" }, fan);
  expect(res.status).toBe(201);
  expect(res.body.message).toMatchObject({ text: "Contract check" });
});
