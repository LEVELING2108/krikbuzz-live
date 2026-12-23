import { expect, test } from "vitest";
import { bucketLabel, nextOver, pickNote, pickState, runsInOver } from "../src/predict";
import { balls } from "./balls";

const ones = (count: number) => Array<number>(count).fill(1);

test("mid-over, the over after it is open, and locks once this one's legal balls are bowled", () => {
  expect(nextOver(balls(1, [1, 1, 1]))).toEqual({ innings: 1, over: 2, ballsToGo: 3 });
  // A wide is bowled again, so it doesn't bring the lock nearer.
  expect(nextOver(balls(1, [1, "wd", 1]))).toEqual({ innings: 1, over: 2, ballsToGo: 4 });
});

test("when an over ends, the next one is about to start, so the one after it opens", () => {
  expect(nextOver(balls(1, ones(6)))).toEqual({ innings: 1, over: 3, ballsToGo: 6 });
});

test("during the last over, the first over of the next innings is open", () => {
  expect(nextOver(balls(1, ones(57)))).toEqual({ innings: 2, over: 1, ballsToGo: 3 });
});

test("once an innings ends, the next innings is about to start, so its second over opens", () => {
  const allOut = balls(1, ["W", "W", "W", "W", "W", "W", "W", "W", "W", "W"]);
  expect(nextOver(allOut)).toEqual({ innings: 2, over: 2, ballsToGo: 6 });
  // The chase reached its target: the next match is next, and it starts with innings 3.
  const chased = [...balls(1, [4]), ...balls(2, [6])];
  expect(nextOver(chased)).toEqual({ innings: 3, over: 2, ballsToGo: 6 });
});

test("before the first ball, over 1 is about to start, so over 2 is open", () => {
  expect(nextOver([])).toEqual({ innings: 1, over: 2, ballsToGo: 6 });
});

test("an over's runs include extras, and an over not in the balls has none to give", () => {
  const played = balls(1, [1, "wd", 4, "W", 0, 6, 1, 2]);
  expect(runsInOver(played, 1, 1)).toBe(13);
  expect(runsInOver(played, 1, 2)).toBe(2);
  expect(runsInOver(played, 1, 3)).toBeNull();
});

test("a pick is open until its over starts, locked while it runs, then scored", () => {
  const played = balls(1, ones(8)); // Over 2 has started.
  const pick = (over: number, points: number | null = null) => ({ matchId: "demo", innings: 1, over, bucket: "6-10" as const, points });
  expect(pickState(pick(3), played)).toBe("open");
  expect(pickState(pick(2), played)).toBe("locked");
  expect(pickState(pick(1, 3), played)).toBe("scored");
  // Over 1 ended, but the score hasn't come back yet: still locked, not lost.
  expect(pickState(pick(1), played)).toBe("locked");
});

test("a pick for an over the innings never reached was not bowled", () => {
  const chased = [...balls(1, [4]), ...balls(2, [6])]; // Innings 2 ended in its first over.
  const pick = { matchId: "demo", innings: 2, over: 3, bucket: "0-5" as const, points: null };
  expect(pickState(pick, chased)).toBe("not bowled");
  expect(pickState({ ...pick, innings: 1 }, chased)).toBe("not bowled");
});

test("buckets read with a dash, and each score says why", () => {
  expect(["0-5", "6-10", "11+"].map((b) => bucketLabel(b as "0-5"))).toEqual(["0–5", "6–10", "11+"]);
  expect([10, 3, 0].map(pickNote)).toEqual(["Right bucket.", "One bucket off.", "Two buckets off."]);
});
