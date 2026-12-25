import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createToken } from "../src/auth/tokens.js";
import { migrate } from "../src/db/migrate.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

// Bonus: push notifications for wickets. Here: subscribing and unsubscribing.

const jwtSecret = "test-only-value-that-is-long-enough";
let db: Awaited<ReturnType<typeof createTestDb>>;
let asha: string;
let bilal: string;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  const { rows } = await db.pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES
       ('asha@example.com', 'x', 'Asha', 'fan'), ('bilal@example.com', 'x', 'Bilal', 'fan')
     RETURNING id`,
  );
  [asha, bilal] = rows.map((row) => createToken(row.id, jwtSecret)) as [string, string];
});
beforeEach(async () => {
  await db.pool.query("DELETE FROM push_subscriptions");
  app = createApp({ pool: db.pool, jwtSecret, simulator: new Simulator(db.pool), pushPublicKey: "BPublicKey" });
});
afterAll(() => db?.close());

/** A subscription as a browser's PushManager gives it. */
const subscription = (endpoint = "https://fcm.googleapis.com/fcm/send/abc123") => ({
  endpoint,
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
});

const subscribe = (token: string | null, body: unknown, matchId = "demo") => {
  const req = request(app).post(`/api/matches/${matchId}/push`);
  return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(body as object);
};

const stored = async () =>
  (await db.pool.query("SELECT endpoint, match_id AS \"matchId\" FROM push_subscriptions ORDER BY endpoint")).rows;

test("a fan turns on wicket alerts for a match", async () => {
  const res = await subscribe(asha, subscription());
  expect(res.status).toBe(201);
  expect(await stored()).toEqual([{ endpoint: "https://fcm.googleapis.com/fcm/send/abc123", matchId: "demo" }]);

  // Again from the same browser: still one subscription, renewed.
  expect((await subscribe(asha, subscription())).status).toBe(201);
  expect(await stored()).toHaveLength(1);
});

test("alerts need a login, a known match and a whole subscription", async () => {
  expect((await subscribe(null, subscription())).status).toBe(401);
  expect((await subscribe(asha, subscription(), "nope")).status).toBe(404);
  expect((await subscribe(asha, { endpoint: "https://fcm.googleapis.com/fcm/send/x" })).status).toBe(400);
  expect((await subscribe(asha, { ...subscription(), keys: { p256dh: "", auth: "a" } })).status).toBe(400);
  expect(await stored()).toEqual([]);
});

test("alerts are only sent to the browsers' own push services", async () => {
  // Otherwise the server could be made to call any address, inside its own network included.
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://127.0.0.1/hook",
    "https://evil.example.com/fcm.googleapis.com",
    "https://fcm.googleapis.com.evil.example.com/x",
    "not a url",
  ]) {
    const res = await subscribe(asha, subscription(endpoint));
    expect(res.status, endpoint).toBe(400);
  }
  for (const endpoint of [
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) {
    expect((await subscribe(asha, subscription(endpoint))).status, endpoint).toBe(201);
  }
});

test("a fan turns alerts off, and can't turn off someone else's", async () => {
  await subscribe(asha, subscription());
  const off = (token: string) =>
    request(app).delete("/api/matches/demo/push").set("Authorization", `Bearer ${token}`)
      .send({ endpoint: "https://fcm.googleapis.com/fcm/send/abc123" });

  expect((await off(bilal)).status).toBe(204);
  expect(await stored()).toHaveLength(1);
  expect((await off(asha)).status).toBe(204);
  expect(await stored()).toEqual([]);
});

test("the browser gets the server's public push key, or 404 when push isn't set up", async () => {
  expect((await request(app).get("/api/push/key")).body).toEqual({ publicKey: "BPublicKey" });
  const without = createApp({ pool: db.pool, jwtSecret, simulator: new Simulator(db.pool) });
  expect((await request(without).get("/api/push/key")).status).toBe(404);
});
