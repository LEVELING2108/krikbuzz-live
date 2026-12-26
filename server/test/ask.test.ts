import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { CANNOT_ANSWER, SIMPLE_ONLY } from "../src/ask/routes.js";
import { createApp } from "../src/app.js";
import type { Generate, Generated } from "../src/ai/generate.js";
import { createToken } from "../src/auth/tokens.js";
import { migrate } from "../src/db/migrate.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

const jwtSecret = "test-only-value-that-is-long-enough";

let db: Awaited<ReturnType<typeof createTestDb>>;
let asha: string;
let users = 0;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
  asha = await newFan();
});

afterAll(() => db?.close());

beforeEach(() => db.pool.query("DELETE FROM balls"));

/** A fan with their own rate limit, so tests do not use up each other's questions. */
async function newFan() {
  users += 1;
  const { rows } = await db.pool.query(
    "INSERT INTO users (email, password_hash, name, role) VALUES ($1, 'x', 'Fan', 'fan') RETURNING id",
    [`fan${users}@example.com`],
  );
  return createToken(rows[0].id, jwtSecret);
}

/** A stand-in AI that gives one reply, or throws it. */
function fakeAi(reply: Generated | Error) {
  return vi.fn<Generate>(async () => {
    if (reply instanceof Error) throw reply;
    return reply;
  });
}

function ask(ai: Generate | null, body: object, { token = asha as string | null, matchId = "demo" } = {}) {
  const app = createApp({ pool: db.pool, jwtSecret, simulator: new Simulator(db.pool), ai });
  const req = request(app).post(`/api/matches/${matchId}/ask`);
  return (token ? req.set("Authorization", `Bearer ${token}`) : req).send(body);
}

/** India's innings: Rohan 4 and 6, Karan out for 0. 10 runs for 1 wicket off 3 balls. */
async function bowlSomeBalls(innings = 1) {
  await db.pool.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type, wicket)
     VALUES ('demo', $1, $4, 1, 1, 'Rohan', 'Mitch', 4, 'none', false),
            ('demo', $2, $4, 1, 2, 'Rohan', 'Mitch', 6, 'none', false),
            ('demo', $3, $4, 1, 3, 'Karan', 'Mitch', 0, 'none', true)`,
    [innings * 10 + 1, innings * 10 + 2, innings * 10 + 3, innings],
  );
}

test("the AI answers from the facts, which go with the question as data", async () => {
  await bowlSomeBalls();
  const ai = fakeAi({ text: "Rohan is the top scorer with 10 runs." });
  const res = await ask(ai, { question: "  Who is the top scorer?  " });

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ answer: "Rohan is the top scorer with 10 runs." });
  const { instruction, input } = ai.mock.calls[0]![0];
  expect(instruction).toContain("UNKNOWN");
  const sent = JSON.parse(input);
  expect(sent.question).toBe("Who is the top scorer?");
  expect(sent.facts.innings[0]).toMatchObject({ battingTeam: "India", runs: 10, wickets: 1 });
});

test("only the current match is used: earlier loops of the demo are left out", async () => {
  await bowlSomeBalls(1);
  await bowlSomeBalls(2);
  await bowlSomeBalls(3);
  const ai = fakeAi({ text: "India have 10." });
  await ask(ai, { question: "What's the score?" });
  const sent = JSON.parse(ai.mock.calls[0]![0].input);
  expect(sent.facts.innings).toHaveLength(1);
  expect(sent.facts.innings[0].battingTeam).toBe("India");
});

test.each([
  ["a number that is not in the facts", { text: "Rohan has scored 47 runs." }],
  ["UNKNOWN, when the facts do not say", { text: "UNKNOWN" }],
  ["UNKNOWN inside a sentence", { text: "The winner is UNKNOWN because the facts do not say." }],
  ["Unknown in small letters", { text: "Unknown." }],
  ["a refusal", { refused: true as const }],
  ["an empty reply", { text: "  " }],
])("%s gets the fixed reply instead", async (_label, reply) => {
  await bowlSomeBalls();
  const res = await ask(fakeAi(reply), { question: "Who will win?" }, { token: await newFan() });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ answer: CANNOT_ANSWER });
});

// Told the score is 10, the AI answered "Australia need to chase 10": a real number, but no target.
test.each([
  "What is the target?",
  "what target do australia need to chase?",
  "What Target Is Australia Chasing",
  "How many runs do Australia need?",
  "What do they need to win?",
  "What is the required run rate?",
])("before the chase starts, the code answers %j and the AI is not asked", async (question) => {
  await bowlSomeBalls();
  const ai = fakeAi({ text: "Australia need to chase 10 runs." });
  const res = await ask(ai, { question }, { token: await newFan() });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ answer: "India are batting first, so there is no target yet." });
  expect(ai).not.toHaveBeenCalled();
});

test("once the chase starts, the AI answers a question about the target", async () => {
  await bowlSomeBalls(1);
  await bowlSomeBalls(2);
  const ai = fakeAi({ text: "The target is 11." });
  const res = await ask(ai, { question: "What is the target?" }, { token: await newFan() });
  expect(res.body).toEqual({ answer: "The target is 11." });
});

test.each(["What was the target in the last match?", "I need to know the score", "Who will win?", "Who is likely to win?"])(
  "before the chase starts, %j still goes to the AI",
  async (question) => {
    await bowlSomeBalls();
    const ai = fakeAi({ text: "UNKNOWN" });
    const res = await ask(ai, { question }, { token: await newFan() });
    expect(ai).toHaveBeenCalledOnce();
    expect(res.body).toEqual({ answer: CANNOT_ANSWER });
  },
);

test("before the first ball there is nothing to ask the AI about", async () => {
  const ai = fakeAi({ text: "unused" });
  const res = await ask(ai, { question: "What's the score?" });
  expect(res.status).toBe(200);
  expect(res.body.answer).toMatch(/no balls/i);
  expect(ai).not.toHaveBeenCalled();
});

test("when no AI answers, or none is set up, a simple question is still answered from the facts", async () => {
  await bowlSomeBalls();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const ai of [fakeAi(new Error("all down")), null]) {
    const res = await ask(ai, { question: "Who is the top scorer?" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ answer: "Rohan is the top scorer of this match with 10 runs." });
  }
  log.mockRestore();
});

test("when no AI answers, a question the code can't answer gets told what it can", async () => {
  await bowlSomeBalls();
  const res = await ask(null, { question: "Will it rain?" }, { token: await newFan() });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ answer: SIMPLE_ONLY });
});

test("if the AI takes longer than the time limit, the answer comes from the facts", async () => {
  await bowlSomeBalls();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = createApp({
    pool: db.pool, jwtSecret, simulator: new Simulator(db.pool),
    ai: () => new Promise(() => {}), askTimeoutMs: 50,
  });
  const res = await request(app).post("/api/matches/demo/ask")
    .set("Authorization", `Bearer ${asha}`).send({ question: "Score?" });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ answer: "India are 10 for 1 in 0.3 overs." });
  log.mockRestore();
});

test.each([
  [{}],
  [{ question: "   " }],
  [{ question: 42 }],
  [{ question: "x".repeat(201) }],
])("%o is rejected with 400", async (body) => {
  expect((await ask(fakeAi({ text: "unused" }), body)).status).toBe(400);
});

test("asking needs a login, and a match that exists", async () => {
  expect((await ask(fakeAi({ text: "x" }), { question: "Score?" }, { token: null })).status).toBe(401);
  const res = await ask(fakeAi({ text: "x" }), { question: "Score?" }, { matchId: "nope" });
  expect(res.status).toBe(404);
});

test("a fan can ask 5 questions a minute; the 6th gets 429", async () => {
  await bowlSomeBalls();
  const token = await newFan();
  const app = createApp({
    pool: db.pool,
    jwtSecret,
    simulator: new Simulator(db.pool),
    ai: fakeAi({ text: "India have 10." }),
  });
  const send = () =>
    request(app).post("/api/matches/demo/ask").set("Authorization", `Bearer ${token}`).send({ question: "Score?" });
  for (let i = 0; i < 5; i += 1) expect((await send()).status).toBe(200);
  const sixth = await send();
  expect(sixth.status).toBe(429);
  expect(Number(sixth.headers["retry-after"])).toBeGreaterThan(0);
});
