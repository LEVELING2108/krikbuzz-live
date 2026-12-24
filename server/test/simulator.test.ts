import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { insertBall, listBallsSince, type Ball } from "../src/matches/balls.js";
import { advance, startInnings } from "../src/simulator/engine.js";
import { Simulator } from "../src/simulator/simulator.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
});
beforeEach(() => db.pool.query("DELETE FROM balls"));
afterAll(() => db?.close());

const stored = () => listBallsSince(db.pool, "demo", 0);

/** Replays the stored balls and checks each one is where the innings says it should be. */
async function expectUnbroken(count: number) {
  const balls = await stored();
  expect(balls.map((ball) => ball.seq)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
  let state = startInnings(1);
  for (const ball of balls) {
    expect([ball.innings, ball.over, ball.ball]).toEqual([
      state.innings,
      Math.floor(state.legalBalls / 6) + 1,
      (state.legalBalls % 6) + 1,
    ]);
    state = advance(state, ball);
  }
}

test("seq keeps rising when one match ends and the next begins", async () => {
  // 0.92 always lands on a wicket, so an innings lasts 10 balls and a match 20.
  const simulator = new Simulator(db.pool, { random: () => 0.92 });
  for (let i = 0; i < 45; i++) await simulator.step();
  const balls = await stored();
  expect(balls.every((ball) => ball.wicket)).toBe(true);
  expect(balls.at(-1)).toMatchObject({ seq: 45, innings: 5 });
  await expectUnbroken(45);
});

test("a restarted simulator carries on from the stored balls", async () => {
  for (let restart = 0; restart < 10; restart++) {
    const simulator = new Simulator(db.pool);
    for (let i = 0; i < 7; i++) await simulator.step();
  }
  await expectUnbroken(70);
});

test("overlapping steps are stored one at a time", async () => {
  const simulator = new Simulator(db.pool);
  await Promise.all(Array.from({ length: 20 }, () => simulator.step()));
  await expectUnbroken(20);
});

test("two simulators at once never break the sequence", async () => {
  const simulators = [new Simulator(db.pool), new Simulator(db.pool)];
  for (let i = 0; i < 20; i++) await Promise.allSettled(simulators.map((s) => s.step()));
  const count = (await stored()).length;
  expect(count).toBeGreaterThanOrEqual(20);
  await expectUnbroken(count);
});

test("start keeps bowling, survives a failed ball, and stop ends it", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let calls = 0;
  const random = () => {
    if (++calls === 2) throw new Error("test failure");
    return Math.random();
  };
  const simulator = new Simulator(db.pool, { intervalMs: 5, random });
  simulator.start();
  simulator.start();
  await vi.waitFor(async () => expect((await stored()).length).toBeGreaterThanOrEqual(5), 5000);
  await simulator.stop();
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();

  const count = (await stored()).length;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect((await stored()).length).toBe(count);
  await expectUnbroken(count);
});

test("a quick stop and start leaves only one loop running", async () => {
  const simulator = new Simulator(db.pool, { intervalMs: 200 });
  const step = vi.spyOn(simulator, "step");
  // Hold the first ball back, so the restart happens while it is being stored.
  let release = () => {};
  simulator["queue"] = new Promise<void>((resolve) => (release = resolve));
  simulator.start();
  await vi.waitFor(() => expect(step).toHaveBeenCalledOnce());
  const stopped = simulator.stop();
  simulator.start();
  release();
  await stopped;
  step.mockClear();
  await new Promise((resolve) => setTimeout(resolve, 900));
  await simulator.stop();
  // One loop bowls about 5 balls in this time; two would bowl about 9.
  expect(step.mock.calls.length).toBeLessThanOrEqual(6);
});

/** Stores balls for one innings by hand, numbered on from the balls already stored. */
async function store(innings: number, deliveries: Pick<Ball, "runs" | "wicket">[]) {
  let seq = (await stored()).length;
  for (const [i, { runs, wicket }] of deliveries.entries()) {
    await insertBall(db.pool, {
      matchId: "demo", seq: ++seq, innings, over: Math.floor(i / 6) + 1, ball: (i % 6) + 1,
      batter: "Batter", bowler: "Bowler", runs, extraType: "none", wicket,
    });
  }
}
const SINGLE = () => 0.4; // Lands on one run.

test("a simulator restarted mid-chase still stops the chase at the target", async () => {
  // First innings: a six, then all out for 6, so the chase needs 7.
  await store(1, [{ runs: 6, wicket: false }, ...Array(10).fill({ runs: 0, wicket: true })]);
  await store(2, [{ runs: 6, wicket: false }]);

  const simulator = new Simulator(db.pool, { random: SINGLE });
  expect(await simulator.step()).toMatchObject({ innings: 2, runs: 1 }); // 7: the target is reached.
  expect(await simulator.step()).toMatchObject({ innings: 3, over: 1, ball: 1 });
});

test("a restart inside an innings already past 10 overs starts the next innings cleanly", async () => {
  // Stored under the old 20-over rule: 70 legal balls of singles.
  await store(1, Array(70).fill({ runs: 1, wicket: false }));

  const simulator = new Simulator(db.pool, { random: SINGLE });
  expect(await simulator.step()).toMatchObject({ innings: 2, over: 1, ball: 1 });
});

test("by default the demo match bowls a ball every 2.9 seconds, inside the brief's 3", async () => {
  // Only the timers are fake: storing a ball still takes real time, which the pace subtracts.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let arrived = () => {};
  const firstBall = new Promise<void>((resolve) => (arrived = resolve));
  const simulator = new Simulator(db.pool, { onBall: () => arrived() });
  // A ball starts the moment its timer fires, before it is stored.
  const started = vi.spyOn(simulator, "step");
  try {
    simulator.start();
    vi.advanceTimersByTime(0);
    await firstBall;
    // Lets the stored ball's callbacks run, so the next ball's timer is set.
    await new Promise((resolve) => setImmediate(resolve));
    expect(started).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2700);
    expect(started).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(started).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    await simulator.stop();
  }
});
