import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { migrate } from "../src/db/migrate.js";
import { insertBall } from "../src/matches/balls.js";
import { createLiveServer } from "../src/server.js";
import type { InningsSummary, SummaryFacts } from "../src/summary/summary.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
let socket: WebSocket | undefined;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
});
beforeEach(async () => {
  await db.pool.query("DELETE FROM innings_summaries");
  await db.pool.query("DELETE FROM balls");
});
afterEach(async () => {
  socket?.terminate();
  await live.simulator.stop();
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
});
afterAll(() => db?.close());

const summary: InningsSummary = { summary: "A short innings.", highlights: ["One.", "Two.", "Three."] };

/** Innings 1 with 59 dot balls, so the next legal ball ends it. */
async function nearlyDoneInnings() {
  for (let i = 0; i < 59; i++) {
    await insertBall(db.pool, {
      matchId: "demo", seq: i + 1, innings: 1, over: Math.floor(i / 6) + 1, ball: (i % 6) + 1,
      batter: "Aarav Mehta", bowler: "Max Thornton", runs: 0, extraType: "none", wicket: false,
    });
  }
}

async function listen(summarize: (facts: SummaryFacts, watched: boolean) => Promise<InningsSummary>) {
  // Every ball a dot ball, so the innings ends when expected.
  live = createLiveServer({ pool: db.pool, jwtSecret: "unused", random: () => 0, summarize });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
  const { port } = live.server.address() as AddressInfo;
  const messages: { type: string }[] = [];
  socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
  socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
  await new Promise((resolve) => socket!.once("open", resolve));
  return messages;
}

test("when an innings ends, its summary is written from its facts, stored and sent to fans", async () => {
  await nearlyDoneInnings();
  const summarize = vi.fn(async (_facts: SummaryFacts) => summary);
  const messages = await listen(summarize);

  expect((await live.simulator.step()).innings).toBe(1); // The 60th legal ball ends innings 1.
  expect((await live.simulator.step()).innings).toBe(2);

  await expect.poll(() => messages.filter((m) => m.type === "summary")).toEqual([
    { type: "summary", matchId: "demo", innings: 1, ...summary },
  ]);
  expect(summarize).toHaveBeenCalledOnce();
  expect(summarize.mock.calls[0]![0]).toMatchObject({ innings: { battingTeam: "India", runs: 0, wickets: 0, overs: "10.0" } });

  const res = await request(live.server).get("/api/matches/demo/summaries");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ summaries: [{ innings: 1, ...summary }] });
});

test("an innings is summed up once, even when the server restarts in the next one", async () => {
  await nearlyDoneInnings();
  const summarize = vi.fn(async (_facts: SummaryFacts) => summary);
  await listen(summarize);
  await live.simulator.step();
  await live.simulator.step();
  await expect.poll(() => summarize.mock.calls.length).toBe(1);

  // A new server sees innings 2 under way: innings 1 already has its summary.
  await live.simulator.stop();
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
  socket?.terminate();
  const again = vi.fn(async () => summary);
  await listen(again);
  await live.simulator.step();
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(again).not.toHaveBeenCalled();
});

test.each([
  ["watched when a fan has the match open", true],
  ["unwatched when every fan has left", false],
])("an ended innings is summed up as %s", async (_label, stays) => {
  await nearlyDoneInnings();
  const summarize = vi.fn(async (_facts: SummaryFacts, _watched: boolean) => summary);
  await listen(summarize);
  await expect.poll(() => live.hub.hasFans("demo")).toBe(true);
  if (!stays) socket!.terminate();
  await expect.poll(() => live.hub.hasFans("demo")).toBe(stays);

  await live.simulator.step();
  await live.simulator.step();
  await expect.poll(() => summarize.mock.calls.map(([, watched]) => watched)).toEqual([stays]);
  // Saved before the test ends, or the row would turn up in the next one.
  await expect.poll(async () => (await db.pool.query("SELECT 1 FROM innings_summaries")).rowCount).toBe(1);
});

test("summaries are listed newest first, and a missing match is 404", async () => {
  await listen(vi.fn(async () => summary));
  for (const innings of [1, 2, 3]) {
    await db.pool.query(
      "INSERT INTO innings_summaries (match_id, innings, summary, highlights) VALUES ('demo', $1, $2, $3)",
      [innings, `Innings ${innings}.`, ["a", "b", "c"]],
    );
  }
  const { body } = await request(live.server).get("/api/matches/demo/summaries");
  expect(body.summaries.map((s: { innings: number }) => s.innings)).toEqual([3, 2, 1]);
  expect((await request(live.server).get("/api/matches/nope/summaries")).status).toBe(404);
});
