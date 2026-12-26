import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, expect, test } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { createTestDb } from "./test-db.js";

const UNIQUE = "23505";
const CHECK = "23514";

let db: Awaited<ReturnType<typeof createTestDb>>;
let firstRuns: string[][];
let userId: number;

beforeAll(async () => {
  db = await createTestDb();
  // Two at once, as when two instances start together.
  firstRuns = await Promise.all([migrate(db.pool), migrate(db.pool)]);
  const { rows } = await db.pool.query(
    "INSERT INTO users (email, password_hash, name) VALUES ('fan@example.com', 'hash', 'Fan') RETURNING id, role",
  );
  userId = rows[0].id;
  expect(rows[0].role).toBe("fan");
});

afterAll(() => db?.close());

function addBall(seq: number, runs = 1, extraType = "none") {
  return db.pool.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type)
     VALUES ('demo', $1, 1, 0, 1, 'Batter', 'Bowler', $2, $3)`,
    [seq, runs, extraType],
  );
}

function predict(over: number, bucket: string) {
  return db.pool.query(
    "INSERT INTO predictions (user_id, match_id, innings, over, bucket) VALUES ($1, 'demo', 1, $2, $3)",
    [userId, over, bucket],
  );
}

test("each migration is applied once, even when two runs start together", async () => {
  expect(firstRuns.flat().sort()).toEqual([
    "001_schema.sql",
    "002_demo_match.sql",
    "003_balls_innings_index.sql",
    "004_innings_summaries.sql",
    "005_push_subscriptions.sql",
    "006_remove_check_accounts.sql",
    "007_remove_chat_limit_test.sql",
  ]);
  expect(await migrate(db.pool)).toEqual([]);
  // Longer than usual: every test file migrates its own schema, and they queue for one lock.
}, 20_000);

test("the deploy-check accounts go, with their chat and picks, and every other fan's stay", async () => {
  const kept = ["fan@example.com", "livecheck@gmail.com", "mylivecheck@example.com"];
  const removed = ["livecheck@example.com", "livecheck2@example.com", "livecheck1766480000000@example.com"];
  const sql = await readFile(new URL("../migrations/006_remove_check_accounts.sql", import.meta.url), "utf8");
  const client = await db.pool.connect();
  const emails = async (query: string) => (await client.query<{ email: string }>(query)).rows.map((row) => row.email);
  try {
    // Rolled back at the end, so the other tests never see these accounts. fan@example.com is there already.
    await client.query("BEGIN");
    await client.query("INSERT INTO users (email, password_hash, name) SELECT unnest($1::text[]), 'hash', 'Live Check'",
      [[...kept.slice(1), ...removed]]);
    await client.query("INSERT INTO chat_messages (match_id, user_id, text) SELECT 'demo', id, 'hi' FROM users");
    await client.query("INSERT INTO predictions (user_id, match_id, innings, over, bucket) SELECT id, 'demo', 9, 9, '0-5' FROM users");
    await client.query(sql);
    expect(await emails("SELECT email FROM users ORDER BY email")).toEqual(kept);
    expect(await emails("SELECT email FROM chat_messages JOIN users ON users.id = user_id ORDER BY email")).toEqual(kept);
    expect(await emails("SELECT email FROM predictions JOIN users ON users.id = user_id ORDER BY email")).toEqual(kept);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

test("only the chat messages that tested the limit go: same id, sender and text", async () => {
  const sql = await readFile(new URL("../migrations/007_remove_chat_limit_test.sql", import.meta.url), "utf8");
  const client = await db.pool.connect();
  const add = (id: number, user: number, text: string) => client.query(
    "INSERT INTO chat_messages (id, match_id, user_id, text) OVERRIDING SYSTEM VALUE VALUES ($1, 'demo', $2, $3)", [id, user, text]);
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO users (id, email, password_hash, name) OVERRIDING SYSTEM VALUE VALUES (98, 'a@example.com', 'hash', 'A')");
    const live = ["What a shot", "Also", "Done", "Aspen", "Hdehs", "Sgsudg", "Shshd", "Sgdvs", "Susvecs", "Yes"];
    for (const [i, text] of live.entries()) await add(12 + i, 98, text);
    await add(22, 98, "Done"); // The same words, sent another time.
    await client.query(sql);
    const { rows } = await client.query("SELECT id, text FROM chat_messages ORDER BY id");
    expect(rows).toEqual([{ id: 12, text: "What a shot" }, { id: 21, text: "Yes" }, { id: 22, text: "Done" }]);

    // On another database these ids can be someone else's messages, or say something else.
    await client.query("DELETE FROM chat_messages");
    await add(13, userId, "Also");
    await add(14, 98, "Done and dusted");
    await client.query(sql);
    expect((await client.query("SELECT id FROM chat_messages ORDER BY id")).rows).toEqual([{ id: 13 }, { id: 14 }]);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

test("the demo match exists", async () => {
  const { rows } = await db.pool.query("SELECT id, status FROM matches");
  expect(rows).toEqual([{ id: "demo", status: "live" }]);
});

test("emails are unique and must be stored in lower case", async () => {
  const add = (email: string) =>
    db.pool.query("INSERT INTO users (email, password_hash, name) VALUES ($1, 'hash', 'X')", [email]);
  await expect(add("fan@example.com")).rejects.toMatchObject({ code: UNIQUE });
  await expect(add("Fan@example.com")).rejects.toMatchObject({ code: CHECK });
});

test("unknown roles are rejected", async () => {
  await expect(
    db.pool.query(
      "INSERT INTO users (email, password_hash, name, role) VALUES ('x@example.com', 'hash', 'X', 'owner')",
    ),
  ).rejects.toMatchObject({ code: CHECK });
});

test("a ball's seq is an integer and unique within a match", async () => {
  await addBall(1);
  const { rows } = await db.pool.query("SELECT seq, commentary FROM balls WHERE seq = 1");
  expect(rows).toEqual([{ seq: 1, commentary: null }]);
  await expect(addBall(1)).rejects.toMatchObject({ code: UNIQUE });
});

test("extras must be a known type and add at least one run", async () => {
  await addBall(10, 1, "wide");
  await addBall(11, 5, "no-ball");
  await addBall(12, 2, "bye");
  await addBall(13, 1, "leg-bye");
  await expect(addBall(14, 0, "wide")).rejects.toMatchObject({ code: CHECK });
  await expect(addBall(15, 1, "penalty")).rejects.toMatchObject({ code: CHECK });
});

test("a fan gets one prediction per over, in the brief's buckets only", async () => {
  await predict(1, "0-5");
  await predict(2, "6-10");
  await predict(3, "11+");
  await expect(predict(1, "11+")).rejects.toMatchObject({ code: UNIQUE });
  await expect(predict(4, "5-10")).rejects.toMatchObject({ code: CHECK });
});

test("an innings summary has exactly 3 highlights, and an innings has only one", async () => {
  const add = (highlights: string[]) =>
    db.pool.query(
      "INSERT INTO innings_summaries (match_id, innings, summary, highlights) VALUES ('demo', 7, 'S', $1)",
      [highlights],
    );
  await expect(add(["a", "b"])).rejects.toMatchObject({ code: CHECK });
  await add(["a", "b", "c"]);
  await expect(add(["a", "b", "c"])).rejects.toMatchObject({ code: UNIQUE });
});
