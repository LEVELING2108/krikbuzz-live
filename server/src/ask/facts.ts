import type { Ball } from "../matches/balls.js";
import type { Match } from "../matches/matches.js";
import { BALLS_PER_OVER, isLegal, scoreboard } from "../matches/scoreboard.js";
import { OVERS_PER_INNINGS } from "../simulator/engine.js";

type Delivery = Pick<Ball, "innings" | "batter" | "bowler" | "runs" | "extraType" | "wicket">;

interface Batter {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

interface Bowler {
  name: string;
  overs: string;
  runs: number;
  wickets: number;
}

export interface InningsFacts {
  name: "first innings" | "second innings";
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: number;
  /** Most runs first. */
  batters: Batter[];
  /** Most wickets first, then fewest runs. */
  bowlers: Bowler[];
}

export interface MatchFacts {
  teams: [string, string];
  innings: InningsFacts[];
  chase?: { battingTeam: string; target: number; runsNeeded: number; ballsLeft: number };
}

/** Runs the batter scored off the delivery: none from wides, byes and leg-byes, or the no-ball run. */
function runsOffBat({ runs, extraType }: Delivery): number {
  if (extraType === "none") return runs;
  return extraType === "no-ball" ? runs - 1 : 0;
}

const oversFrom = (legalBalls: number) =>
  `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;

function inningsFacts(
  balls: Delivery[],
  name: InningsFacts["name"],
  battingTeam: string,
  bowlingTeam: string,
): InningsFacts {
  const batters = new Map<string, Batter>();
  const bowlers = new Map<string, Bowler & { legalBalls: number }>();
  let fours = 0;
  let sixes = 0;
  let extras = 0;

  for (const ball of balls) {
    const batter = batters.get(ball.batter) ?? { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    batters.set(ball.batter, batter);
    const bowler = bowlers.get(ball.bowler) ?? { name: ball.bowler, overs: "", runs: 0, wickets: 0, legalBalls: 0 };
    bowlers.set(ball.bowler, bowler);

    const offBat = runsOffBat(ball);
    extras += ball.runs - offBat;
    batter.runs += offBat;
    if (ball.extraType !== "wide") batter.balls += 1;
    if (offBat === 4) (batter.fours += 1), (fours += 1);
    if (offBat === 6) (batter.sixes += 1), (sixes += 1);
    if (ball.wicket) (batter.out = true), (bowler.wickets += 1);
    // Byes and leg-byes are not the bowler's fault.
    if (ball.extraType !== "bye" && ball.extraType !== "leg-bye") bowler.runs += ball.runs;
    if (isLegal(ball)) bowler.legalBalls += 1;
  }

  return {
    name,
    battingTeam,
    bowlingTeam,
    ...scoreboard(balls),
    fours,
    sixes,
    extras,
    batters: [...batters.values()].sort((a, b) => b.runs - a.runs),
    bowlers: [...bowlers.values()]
      .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
      .map(({ legalBalls, ...bowler }) => ({ ...bowler, overs: oversFrom(legalBalls) })),
  };
}

/**
 * The stats of the current match, worked out from its balls: the first innings, and the second
 * once it has started. In the demo the innings keep counting up, and odd ones are team A batting.
 */
export function matchFacts(match: Pick<Match, "teamA" | "teamB">, balls: Delivery[]): MatchFacts {
  const facts: MatchFacts = { teams: [match.teamA, match.teamB], innings: [] };
  if (balls.length === 0) return facts;

  const latest = Math.max(...balls.map((ball) => ball.innings));
  const first = latest % 2 === 1 ? latest : latest - 1;
  facts.innings.push(
    inningsFacts(balls.filter((ball) => ball.innings === first), "first innings", match.teamA, match.teamB),
  );
  if (latest === first) return facts;

  const second = balls.filter((ball) => ball.innings === latest);
  facts.innings.push(inningsFacts(second, "second innings", match.teamB, match.teamA));
  const target = facts.innings[0]!.runs + 1;
  const runs = facts.innings[1]!.runs;
  const ballsLeft = OVERS_PER_INNINGS * BALLS_PER_OVER - second.filter(isLegal).length;
  facts.chase = { battingTeam: match.teamB, target, runsNeeded: Math.max(0, target - runs), ballsLeft };
  return facts;
}
