import { expect, test } from "vitest";
import type { Ball } from "../src/matches/balls.js";
import { matchResult } from "../src/matches/result.js";

const match = { teamA: "India", teamB: "Australia" };

/** One innings of balls, worked by hand: a number is runs off a legal ball, "W" a wicket. */
function innings(number: number, outcomes: (number | "W")[]): Ball[] {
  return outcomes.map((outcome, i) => ({
    matchId: "demo", seq: number * 1000 + i, innings: number, over: Math.floor(i / 6) + 1,
    ball: (i % 6) + 1, batter: "Batter", bowler: "Bowler", runs: outcome === "W" ? 0 : outcome,
    extraType: "none", wicket: outcome === "W", commentary: null, createdAt: new Date(0),
  }));
}
const allOut = Array<"W">(10).fill("W");
// India bat first: a six, then all out for 6, so Australia need 7.
const india = innings(1, [6, ...allOut]);

test.each([
  ["all out short of the target", [4, ...allOut], "India won by 2 runs"],
  ["all out one short", [5, ...allOut], "India won by 1 run"],
  ["ten overs short of the target", Array(60).fill(0), "India won by 6 runs"],
  ["all out level with the first innings", [6, ...allOut], "Match tied"],
  ["the target reached for one wicket", ["W", 4, 3], "Australia won by 9 wickets"],
  ["the target reached for nine wickets", [...allOut.slice(1), 4, 3], "Australia won by 1 wicket"],
] as const)("%s: %s", (_label, chase, result) => {
  expect(matchResult(match, [...india, ...innings(2, [...chase])])).toBe(result);
});

test("no result while the match is still going", () => {
  expect(matchResult(match, india.slice(0, 3))).toBeNull();
  expect(matchResult(match, india)).toBeNull();
  expect(matchResult(match, [...india, ...innings(2, [4])])).toBeNull();
});

test("later matches keep India batting first, in the odd innings", () => {
  const later = [...innings(5, [6, ...allOut]), ...innings(6, [4, ...allOut])];
  expect(matchResult(match, later)).toBe("India won by 2 runs");
});
