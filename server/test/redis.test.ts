import { randomUUID } from "node:crypto";
import { afterEach, expect, test } from "vitest";
import type { LiveMessage } from "../src/live/bus.js";
import { connectRedis, redisReachable, type RedisShared } from "../src/live/redis.js";

// Deliberately ignores REDIS_URL, so tests can never touch a real Redis: the local one from
// docker-compose.yml (also started in CI).
const url = process.env.TEST_REDIS_URL || "redis://127.0.0.1:6380";

let opened: RedisShared[] = [];
afterEach(async () => {
  for (const shared of opened) await shared.close();
  opened = [];
});

/** Two instances' connections, with keys of their own so test runs don't meet. */
async function twoInstances() {
  const prefix = `test-${randomUUID()}`;
  const a = await connectRedis(url, { prefix });
  const b = await connectRedis(url, { prefix });
  opened.push(a, b);
  return [a, b] as const;
}

function collect(shared: RedisShared) {
  const got: [string, LiveMessage][] = [];
  shared.bus.subscribe((matchId, message) => got.push([matchId, message]));
  return got;
}

test("a message published on one instance reaches the other in order, and its own once", async () => {
  const [a, b] = await twoInstances();
  const onA = collect(a);
  const onB = collect(b);
  for (let seq = 1; seq <= 20; seq++) a.bus.publish("demo", { type: "ball", seq });

  await expect.poll(() => onB.length).toBe(20);
  expect(onB.map(([, m]) => m.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  expect(onB[0]).toEqual(["demo", { type: "ball", seq: 1 }]);
  // Delivered to its own fans at once, not again when Redis echoes it back.
  expect(onA).toHaveLength(20);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(onA).toHaveLength(20);
});

test("a limit is counted across instances, and says when to try again", async () => {
  const [a, b] = await twoInstances();
  const onA = a.limits.limiter("chat", 5, 10_000);
  const onB = b.limits.limiter("chat", 5, 10_000);
  const results = [];
  for (let n = 1; n <= 6; n++) results.push(await (n % 2 ? onA : onB).take(7));

  expect(results.slice(0, 5).every((r) => r.allowed)).toBe(true);
  const refused = results[5]!;
  expect(refused.allowed).toBe(false);
  if (!refused.allowed) expect(refused.retryAfterMs).toBeGreaterThan(9000);
  // Another fan, and another limit, keep their own counts.
  expect((await onB.take(8)).allowed).toBe(true);
  expect((await b.limits.limiter("ask", 5, 60_000).take(7)).allowed).toBe(true);
});

test("one instance holds the lock until it lets go or stops renewing it", async () => {
  const [a, b] = await twoInstances();
  const timing = { ttlMs: 300, renewMs: 50 };
  const lockA = a.lock(timing);
  const lockB = b.lock(timing);

  expect(await lockA.hold()).toBe(true);
  expect(await lockB.hold()).toBe(false);
  expect(await lockA.hold()).toBe(true); // Renewed.
  await lockA.release();
  expect(await lockB.hold()).toBe(true);

  // B stops renewing, as a crashed instance would: the lock expires and A can take it.
  expect(await lockA.hold()).toBe(false);
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(await lockA.hold()).toBe(true);
  // B can't let go of a lock it no longer holds.
  await lockB.release();
  expect(await lockB.hold()).toBe(false);
});

test("an unreachable Redis is reported quickly, so the server can start as one instance", async () => {
  const startedAt = Date.now();
  // Nothing listens on port 1.
  expect(await redisReachable("redis://127.0.0.1:1", 1000)).toBe(false);
  expect(Date.now() - startedAt).toBeLessThan(3000);
  expect(await redisReachable(url, 1000)).toBe(true);
});

test("when Redis is lost, the limits let fans through rather than fail", async () => {
  const [a] = await twoInstances();
  const limiter = a.limits.limiter("chat", 5, 10_000);
  await a.close();
  opened = opened.filter((shared) => shared !== a);
  expect(await limiter.take(7)).toEqual({ allowed: true });
});
