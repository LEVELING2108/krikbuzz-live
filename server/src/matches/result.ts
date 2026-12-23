import { OVERS_PER_INNINGS, WICKETS_PER_INNINGS } from "../simulator/engine.js";
import type { Ball } from "./balls.js";
import { BALLS_PER_OVER, isLegal } from "./scoreboard.js";

type ResultBall = Pick<Ball, "innings" | "runs" | "extraType" | "wicket">;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * How a match ended, such as "India won by 7 runs", from the balls of its two innings; null until
 * the chase is over. The first team bats in the odd innings, as the simulator bowls them.
 */
export function matchResult(match: { teamA: string; teamB: string }, balls: ResultBall[]): string | null {
  const first = Math.min(...balls.map((ball) => ball.innings));
  const total = (innings: number) => {
    const these = balls.filter((ball) => ball.innings === innings);
    return {
      runs: these.reduce((sum, ball) => sum + ball.runs, 0),
      wickets: these.filter((ball) => ball.wicket).length,
      legalBalls: these.filter(isLegal).length,
    };
  };
  const [batFirst, chase] = [total(first), total(first + 1)];
  const [teamFirst, teamSecond] = first % 2 === 1 ? [match.teamA, match.teamB] : [match.teamB, match.teamA];

  if (chase.runs > batFirst.runs) {
    return `${teamSecond} won by ${plural(WICKETS_PER_INNINGS - chase.wickets, "wicket")}`;
  }
  const chaseOver =
    chase.wickets >= WICKETS_PER_INNINGS || chase.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER;
  if (!chaseOver) return null;
  if (chase.runs === batFirst.runs) return "Match tied";
  return `${teamFirst} won by ${plural(batFirst.runs - chase.runs, "run")}`;
}
