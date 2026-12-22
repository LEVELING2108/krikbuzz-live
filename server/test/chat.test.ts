import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { WebSocket } from "ws";
import { createToken } from "../src/auth/tokens.js";
import { createModerator } from "../src/chat/moderation.js";
import { migrate } from "../src/db/migrate.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
let asha: string;
let bilal: string;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  const { rows } = await db.pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES
       ('asha@example.com', 'x', 'Asha', 'fan'), ('bilal@example.com', 'x', 'Bilal', 'admin')
     RETURNING id`,
  );
  [asha, bilal] = rows.map((row) => createToken(row.id, jwtSecret)) as [string, string];
});

beforeEach(async () => {
  await db.pool.query("DELETE FROM chat_messages");
  // An AI that blocks anything mentioning "grandmother", to tell its verdicts apart.
  const ai = async (text: string): Promise<"allow" | "block"> =>
    text.includes("grandmother") ? "block" : "allow";
  live = createLiveServer({ pool: db.pool, jwtSecret, moderator: createModerator(ai) });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
});

afterAll(() => db?.close());

const say = (token: string | null, body: object, matchId = "demo") => {
  const req = request(live.server).post(`/api/matches/${matchId}/chat`);
  return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(body);
};

test("a message is stored and reaches everyone watching the match", async () => {
  const { port } = live.server.address() as AddressInfo;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  const received: unknown[] = [];
  socket.on("message", (data) => received.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket.once("open", resolve));

  const res = await say(asha, { text: "  What a catch!  " });
  const message = {
    id: expect.any(Number),
    userId: expect.any(Number),
    name: "Asha",
    text: "What a catch!",
    createdAt: expect.any(String),
  };
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ message });
  await expect.poll(() => received).toEqual([{ type: "chat", matchId: "demo", message }]);
  socket.terminate();

  const history = await request(live.server).get("/api/matches/demo/chat");
  expect(history.body).toEqual({ messages: [message] });
});

test("abuse is blocked with 422, whether the word filter or the AI catches it, and is not stored", async () => {
  for (const text of ["you fucking idiot", "you bat like my grandmother"]) {
    const res = await say(asha, { text });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "This message breaks the chat rules" });
  }
  expect((await request(live.server).get("/api/matches/demo/chat")).body).toEqual({ messages: [] });
});

test("the 6th message within 10 seconds gets 429", async () => {
  for (let i = 1; i <= 5; i++) expect((await say(asha, { text: `message ${i}` })).status).toBe(201);
  const sixth = await say(asha, { text: "message 6" });
  expect(sixth.status).toBe(429);
  expect(Number(sixth.headers["retry-after"])).toBeGreaterThanOrEqual(9);
  expect((await say(bilal, { text: "someone else" })).status).toBe(201);
});

test("blocked messages count towards the limit too", async () => {
  for (let i = 0; i < 5; i++) await say(asha, { text: "shit" });
  expect((await say(asha, { text: "fine now" })).status).toBe(429);
});

test.each([
  ["no text", {}],
  ["blank text", { text: "   " }],
  ["text that is not a string", { text: 42 }],
  ["text over 280 characters", { text: "a".repeat(281) }],
])("%s gets 400", async (_label, body) => {
  expect((await say(asha, body)).status).toBe(400);
});

test("chat needs a login, and a known match", async () => {
  expect((await say(null, { text: "hi" })).status).toBe(401);
  expect((await say(asha, { text: "hi" }, "nope")).status).toBe(404);
});

test("the chat history returns the latest 50 messages, oldest first", async () => {
  const { rows } = await db.pool.query("SELECT id FROM users WHERE name = 'Asha'");
  await db.pool.query(
    "INSERT INTO chat_messages (match_id, user_id, text) SELECT 'demo', $1, 'm' || n FROM generate_series(1, 60) n",
    [rows[0].id],
  );
  const { messages } = (await request(live.server).get("/api/matches/demo/chat")).body;
  expect(messages.map((m: { text: string }) => m.text)).toEqual(
    Array.from({ length: 50 }, (_, i) => `m${i + 11}`),
  );
});
