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
  for (const balls of innings.values()) {
    const legal = balls.filter(isLegal);
    const wickets = balls.filter((ball) => ball.wicket).length;
    expect(wickets === 10 || legal.length === 120).toBe(true);
    expect(wickets).toBeLessThanOrEqual(10);
    expect(legal.length).toBeLessThanOrEqual(120);
    endings.add(wickets === 10 ? "all out" : "20 overs");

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
    // No bowler gets more than four overs.
    for (const bowler of new Set(balls.map((ball) => ball.bowler))) {
      const overs = new Set(balls.filter((b) => b.bowler === bowler).map((b) => b.over));
      expect(overs.size).toBeLessThanOrEqual(4);
    }
  }
  expect([...endings].sort()).toEqual(["20 overs", "all out"]);
  expect([...seen].sort()).toEqual(["bye", "leg-bye", "no-ball", "none", "wicket", "wide"]);
});

test("a wide or no-ball does not use up a ball", () => {
  const start = startInnings(1);
  expect(advance(start, delivery(1, "wide"))).toEqual(start);
  expect(advance(start, delivery(5, "no-ball"))).toEqual(start);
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
  const lastBall = { ...startInnings(2), legalBalls: 119 };
  expect(advance(lastBall, delivery(1, "wide")).innings).toBe(2);
  expect(advance(lastBall, delivery(0))).toEqual(startInnings(3));
  const opener = (innings: number) => bowl(startInnings(innings), () => 0).batter;
  expect(opener(1)).toBe(opener(3));
  expect(opener(1)).not.toBe(opener(2));
});
