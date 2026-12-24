import { expect, test } from "vitest";
import { loadReport } from "../scripts/load-report.js";

// Balls 11, 12 and 13 were stored at 1000, 4000 and 7000 ms.
const stored = [
  { seq: 11, storedAt: 1000 },
  { seq: 12, storedAt: 4000 },
  { seq: 13, storedAt: 7000 },
];
const on = (...delays: number[]) => delays.map((delay, i) => ({ seq: 11 + i, receivedAt: stored[i]!.storedAt + delay }));

test("every fan getting every ball in time passes, with the delays and the spread between fans", () => {
  const report = loadReport({ stored, fans: [on(100, 200, 300), on(150, 250, 900)], clockOffsetMs: 0 });
  expect(report).toEqual({
    fans: 2,
    balls: 3,
    deliveries: 6,
    delayMs: { median: 200, p95: 900, max: 900 },
    spreadMs: { median: 50, max: 600 },
    joining: { balls: 0, maxDelayMs: 0 },
    incompleteFans: 0,
    slowBalls: [],
    passed: true,
  });
});

test("a fan that misses a ball, gets one twice or gets them out of order fails the run", () => {
  const [a, b, c] = on(100, 100, 100);
  for (const fan of [[a!, c!], [a!, b!, b!, c!], [a!, c!, b!]]) {
    const report = loadReport({ stored, fans: [on(100, 100, 100), fan], clockOffsetMs: 0 });
    expect(report).toMatchObject({ incompleteFans: 1, passed: false });
  }
});

test("one ball reaching a fan 1 second or more after it was stored fails the run", () => {
  expect(loadReport({ stored, fans: [on(100, 1000, 100)], clockOffsetMs: 0 }).passed).toBe(false);
});

test("a clock running ahead is taken off the delays, but not the spread", () => {
  const report = loadReport({ stored, fans: [on(400, 400, 400), on(500, 500, 500)], clockOffsetMs: 300 });
  expect(report.delayMs).toEqual({ median: 100, p95: 200, max: 200 });
  expect(report.spreadMs).toEqual({ median: 100, max: 100 });
});

test("each ball that reached a fan 1 second or more late is listed, with how many fans and how late", () => {
  const report = loadReport({ stored, fans: [on(100, 1200, 1000), on(100, 300, 1500), on(100, 1100, 200)], clockOffsetMs: 0 });
  expect(report.slowBalls).toEqual([
    { seq: 12, lateFans: 2, maxDelayMs: 1200 },
    { seq: 13, lateFans: 2, maxDelayMs: 1500 },
  ]);
});

test("balls stored before the last fan connected are checked for order, but timed only as joining", () => {
  // Ball 11 was stored at 1000 ms, before the second fan connected at 1500 ms: it reached that fan as a replay.
  const report = loadReport({
    stored,
    fans: [on(100, 100, 100), on(1700, 200, 300)],
    openedAt: [0, 1500],
    clockOffsetMs: 0,
  });
  expect(report).toMatchObject({
    balls: 2,
    deliveries: 4,
    delayMs: { median: 100, p95: 300, max: 300 },
    joining: { balls: 1, maxDelayMs: 1700 },
    incompleteFans: 0,
    slowBalls: [],
    passed: true,
  });

  // A fan missing a joining ball still fails the run.
  const missed = loadReport({ stored, fans: [on(100, 100, 100), on(1700, 200, 300).slice(1)], openedAt: [0, 1500], clockOffsetMs: 0 });
  expect(missed).toMatchObject({ incompleteFans: 1, passed: false });
});
