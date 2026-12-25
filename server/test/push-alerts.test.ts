import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { insertBall, type Ball } from "../src/matches/balls.js";
import { createWicketAlerts, type SendPush } from "../src/push/alerts.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let userId: number;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  await db.pool.query("INSERT INTO matches (id, team_a, team_b, status) VALUES ('other', 'Kenya', 'Nepal', 'live')");
  const { rows } = await db.pool.query(
    "INSERT INTO users (email, password_hash, name, role) VALUES ('asha@example.com', 'x', 'Asha', 'fan') RETURNING id",
  );
  userId = rows[0].id;
});
beforeEach(async () => {
  await db.pool.query("DELETE FROM push_subscriptions");
  await db.pool.query("DELETE FROM balls");
});
afterAll(() => db?.close());

async function subscribed(endpoint: string, matchId = "demo", age = "0 minutes") {
  await db.pool.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, match_id, p256dh, auth, created_at)
     VALUES ($1, $2, $3, 'key', 'auth', now() - $4::interval)`,
    [endpoint, userId, matchId, age],
  );
}

/** India 12/0 after 4 balls, then a wicket: 12/1 in 0.5 overs. */
async function inningsWithWicket(): Promise<Ball> {
  const runs = [4, 0, 6, 2];
  for (let i = 0; i < runs.length; i++) {
    await insertBall(db.pool, {
      matchId: "demo", seq: i + 1, innings: 1, over: 1, ball: i + 1,
      batter: "Aarav Mehta", bowler: "Max Thornton", runs: runs[i]!, extraType: "none", wicket: false,
    });
  }
  return insertBall(db.pool, {
    matchId: "demo", seq: 5, innings: 1, over: 1, ball: 5,
    batter: "Aarav Mehta", bowler: "Max Thornton", runs: 0, extraType: "none", wicket: true,
  });
}

const endpoints = async () =>
  (await db.pool.query("SELECT endpoint FROM push_subscriptions ORDER BY endpoint")).rows.map((r) => r.endpoint);

test("a wicket alerts every fan of the match whose alerts are still on", async () => {
  await subscribed("https://fcm.googleapis.com/a");
  await subscribed("https://fcm.googleapis.com/b");
  await subscribed("https://fcm.googleapis.com/other-match", "other");
  await subscribed("https://fcm.googleapis.com/expired", "demo", "3 hours");
  const send = vi.fn<SendPush>(async () => {});
  const alerts = createWicketAlerts({ pool: db.pool, send, forMs: 2 * 60 * 60 * 1000 });

  await alerts(await inningsWithWicket());

  expect(send.mock.calls.map(([sub]) => sub.endpoint).sort()).toEqual(["https://fcm.googleapis.com/a", "https://fcm.googleapis.com/b"]);
  const [sub, payload] = send.mock.calls[0]!;
  expect(sub.keys).toEqual({ p256dh: "key", auth: "auth" });
  expect(JSON.parse(payload)).toEqual({
    title: "Wicket! India 12/1",
    body: "Max Thornton to Aarav Mehta, out · 0.5 overs",
    url: "/match/demo",
    tag: "wicket-demo",
  });
  // Alerts that have run their time are dropped, not kept for ever.
  expect(await endpoints()).toEqual(["https://fcm.googleapis.com/a", "https://fcm.googleapis.com/b", "https://fcm.googleapis.com/other-match"]);
});

test("a subscription its push service says is gone is dropped; a passing failure keeps it", async () => {
  await subscribed("https://fcm.googleapis.com/gone");
  await subscribed("https://fcm.googleapis.com/busy");
  const send = vi.fn<SendPush>(async (sub) => {
    throw Object.assign(new Error("push service said no"), { statusCode: sub.endpoint.endsWith("gone") ? 410 : 503 });
  });
  const alerts = createWicketAlerts({ pool: db.pool, send, forMs: 60_000 });

  await expect(alerts(await inningsWithWicket())).resolves.toBeUndefined();
  expect(await endpoints()).toEqual(["https://fcm.googleapis.com/busy"]);
});

test("only wickets alert, sent by the instance that bowled them", async () => {
  const alertWicket = vi.fn(async (_ball: Ball) => {});
  let roll = 0; // 0 bowls a dot ball; 0.92 falls in the wicket's share of the outcomes.
  const live = createLiveServer({ pool: db.pool, jwtSecret: "unused-unused-unused-unused-unused", random: () => roll, alertWicket });
  try {
    expect((await live.simulator.step()).wicket).toBe(false);
    roll = 0.92;
    const wicket = await live.simulator.step();
    expect(wicket.wicket).toBe(true);
    await expect.poll(() => alertWicket.mock.calls.length).toBe(1);
    expect(alertWicket.mock.calls[0]![0]).toMatchObject({ seq: wicket.seq, wicket: true });
  } finally {
    await live.hub.close();
  }
});
