import { expect, test } from "vitest";
import { advance, bowl, startInnings, type SimulatedBall } from "../src/simulator/engine.js";

/** Repeatable random numbers (mulberry32), so a failure can be reproduced. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const isLegal = (ball: SimulatedBall) => !["wide", "no-ball"].includes(ball.extraType);
const delivery = (runs: number, extraType: SimulatedBall["extraType"] = "none", wicket = false) => ({
  runs,
  extraType,
  wicket,
});

test("200 innings all follow the rules of the game", () => {
  const random = seeded(1);
  const innings = new Map<number, SimulatedBall[]>();
  let state = startInnings(1);
  while (state.innings <= 200) {
    const ball = bowl(state, random);
    innings.set(ball.innings, [...(innings.get(ball.innings) ?? []), ball]);
    state = advance(state, ball);
  }

  const endings = new Set<string>();
  const seen = new Set<string>();
  let firstInningsRuns = 0;
  for (const [number, balls] of innings) {
    const legal = balls.filter(isLegal);
    const wickets = balls.filter((ball) => ball.wicket).length;
    const runs = balls.reduce((total, ball) => total + ball.runs, 0);
    // The chase stops as soon as it passes the first innings, and not a ball earlier.
    const chasing = number % 2 === 0;
    const chased = chasing && runs > firstInningsRuns;
    if (chased) expect(runs - balls.at(-1)!.runs).toBeLessThanOrEqual(firstInningsRuns);
    if (!chasing) firstInningsRuns = runs;
    expect(chased || wickets === 10 || legal.length === 60).toBe(true);
    expect(wickets).toBeLessThanOrEqual(10);
    expect(legal.length).toBeLessThanOrEqual(60);
    endings.add(chased ? "chased" : wickets === 10 ? "all out" : "10 overs");

    let legalBefore = 0;
    for (const ball of balls) {
      expect([ball.over, ball.ball]).toEqual([Math.floor(legalBefore / 6) + 1, (legalBefore % 6) + 1]);
      expect(ball.batter).toBeTruthy();
      expect(ball.bowler).toBeTruthy();
      if (isLegal(ball)) legalBefore += 1;
      seen.add(ball.wicket ? "wicket" : ball.extraType);
    }
    // A dismissed batter never bats again.
    balls.forEach((ball, i) => {
      if (ball.wicket) expect(balls.slice(i + 1).some((b) => b.batter === ball.batter)).toBe(false);
    });
    // No bowler gets more than two of the ten overs.
    for (const bowler of new Set(balls.map((ball) => ball.bowler))) {
      const overs = new Set(balls.filter((b) => b.bowler === bowler).map((b) => b.over));
      expect(overs.size).toBeLessThanOrEqual(2);
    }
  }
  // All out is rare in 10 overs at these odds; the simulator tests bowl a side out on purpose.
  expect(endings).toContain("10 overs");
  expect(endings).toContain("chased");
  expect([...seen].sort()).toEqual(["bye", "leg-bye", "no-ball", "none", "wicket", "wide"]);
});

test("a wide or no-ball adds runs but does not use up a ball", () => {
  const start = startInnings(1);
  expect(advance(start, delivery(1, "wide"))).toEqual({ ...start, runs: 1 });
  expect(advance(start, delivery(5, "no-ball"))).toEqual({ ...start, runs: 5 });
});

test("batters swap ends on odd runs and at the end of an over", () => {
  const start = startInnings(1);
  expect(advance(start, delivery(1)).striker).toBe(1);
  expect(advance(start, delivery(1, "leg-bye")).striker).toBe(1);
  expect(advance(start, delivery(2)).striker).toBe(0);
  const lastBall = { ...start, legalBalls: 5 };
  expect(advance(lastBall, delivery(0)).striker).toBe(1);
  expect(advance(lastBall, delivery(1)).striker).toBe(0);
});

test("teams alternate and the innings number keeps rising", () => {
  const lastBall = { ...startInnings(2, 500), legalBalls: 59 };
  expect(advance(lastBall, delivery(1, "wide")).innings).toBe(2);
  expect(advance(lastBall, delivery(0))).toEqual(startInnings(3));
  const opener = (innings: number) => bowl(startInnings(innings), () => 0).batter;
  expect(opener(1)).toBe(opener(3));
  expect(opener(1)).not.toBe(opener(2));
});

test("the second innings chases one more than the first innings made", () => {
  const lastBall = { ...startInnings(1), runs: 50, legalBalls: 59 };
  expect(advance(lastBall, delivery(1))).toEqual(startInnings(2, 52));
});

test("the chase ends as soon as the target is reached, and the next match begins", () => {
  const chasing = { ...startInnings(2, 52), runs: 48, legalBalls: 10 };
  expect(advance(chasing, delivery(3))).toMatchObject({ innings: 2, runs: 51 });
  expect(advance(chasing, delivery(4))).toEqual(startInnings(3));
  expect(advance(chasing, delivery(5, "wide"))).toEqual(startInnings(3));
});

test("an innings already past 10 overs, from the old 20-over rule, ends on its next legal ball", () => {
  const longInnings = { ...startInnings(1), runs: 120, legalBalls: 70 };
  expect(advance(longInnings, delivery(1, "wide"))).toMatchObject({ innings: 1 });
  expect(advance(longInnings, delivery(0))).toEqual(startInnings(2, 121));
});
