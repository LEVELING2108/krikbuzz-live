import type { Ball } from "./balls.js";

export const BALLS_PER_OVER = 6;

type ScoredBall = Pick<Ball, "runs" | "extraType" | "wicket">;

/** Wides and no-balls add runs but do not count towards the over. */
export const isLegal = (ball: Pick<Ball, "extraType">) =>
  ball.extraType !== "wide" && ball.extraType !== "no-ball";

export interface Scoreboard {
  runs: number;
  wickets: number;
  /** Completed overs, then balls into the next one: "3.2" is 20 legal balls. */
  overs: string;
  /** Runs per over, to two decimal places. */
  runRate: number;
}

/** The score of one innings from its balls. */
export function scoreboard(balls: ScoredBall[]): Scoreboard {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  for (const ball of balls) {
    runs += ball.runs;
    if (ball.wicket) wickets += 1;
    if (isLegal(ball)) legalBalls += 1;
  }
  return {
    runs,
    wickets,
    overs: `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`,
    runRate: legalBalls ? Math.round((runs * BALLS_PER_OVER * 100) / legalBalls) / 100 : 0,
  };
}
