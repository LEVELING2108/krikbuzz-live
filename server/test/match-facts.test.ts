import { expect, test } from "vitest";
import { matchFacts } from "../src/ask/facts.js";
import type { Ball } from "../src/matches/balls.js";

type Delivery = Pick<Ball, "innings" | "batter" | "bowler" | "runs" | "extraType" | "wicket">;

const match = { teamA: "India", teamB: "Australia" };
const ball = (
  innings: number,
  batter: string,
  bowler: string,
  runs: number,
  extraType: Ball["extraType"] = "none",
  wicket = false,
): Delivery => ({ innings, batter, bowler, runs, extraType, wicket });

// Innings 3 of the endless demo is India's first innings of its second match.
const firstInnings = [
  ball(3, "Aarav", "Xavier", 4),
  ball(3, "Aarav", "Xavier", 1, "wide"),
  ball(3, "Aarav", "Xavier", 6),
  ball(3, "Aarav", "Xavier", 5, "no-ball"), // A no-ball hit for four.
  ball(3, "Aarav", "Xavier", 1),
  ball(3, "Bilal", "Xavier", 0, "none", true),
  ball(3, "Chetan", "Xavier", 2, "leg-bye"),
  ball(3, "Chetan", "Yusuf", 6),
];

test("one innings: team score, batters by runs and bowlers, worked out by hand", () => {
  expect(matchFacts(match, firstInnings)).toEqual({
    teams: ["India", "Australia"],
    innings: [
      {
        name: "first innings",
        battingTeam: "India",
        bowlingTeam: "Australia",
        runs: 25,
        wickets: 1,
        overs: "1.0",
        runRate: 25,
        fours: 2,
        sixes: 2,
        extras: 4,
        batters: [
          { name: "Aarav", runs: 15, balls: 4, fours: 2, sixes: 1, out: false },
          { name: "Chetan", runs: 6, balls: 2, fours: 0, sixes: 1, out: false },
          { name: "Bilal", runs: 0, balls: 1, fours: 0, sixes: 0, out: true },
        ],
        bowlers: [
          { name: "Xavier", overs: "0.5", runs: 17, wickets: 1 },
          { name: "Yusuf", overs: "0.1", runs: 6, wickets: 0 },
        ],
      },
    ],
  });
});

test("in the second innings, the chase is worked out from the first", () => {
  const facts = matchFacts(match, [...firstInnings, ball(4, "Dan", "Zaheer", 1)]);
  expect(facts.innings.map((innings) => [innings.name, innings.battingTeam, innings.runs])).toEqual([
    ["first innings", "India", 25],
    ["second innings", "Australia", 1],
  ]);
  expect(facts.chase).toEqual({ battingTeam: "Australia", target: 26, runsNeeded: 25, ballsLeft: 119 });
});

test("no balls means no innings", () => {
  expect(matchFacts(match, [])).toEqual({ teams: ["India", "Australia"], innings: [] });
});
