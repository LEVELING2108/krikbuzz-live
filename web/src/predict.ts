/**
 * The Predict tab's rules, worked out from the balls: which over is open, how soon it locks, and
 * where each of the fan's picks stands. The server has the final say on locking and scoring.
 */
import { BALLS_PER_OVER, isLegal, matchView, OVERS_PER_INNINGS, type Ball } from "./match";

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

export interface Prediction {
  matchId: string;
  innings: number;
  over: number;
  bucket: Bucket;
  /** Null until the over has been scored. */
  points: number | null;
}

/** "6–10": the bucket as people read it. The API's value keeps its hyphen. */
export const bucketLabel = (bucket: Bucket) => bucket.replace("-", "–");

const NO_TEAMS = { teamA: "", teamB: "" };

/** Whether the innings of the latest ball has ended: all out, out of overs, or the target reached. */
function lastInningsEnded(balls: Ball[]): boolean {
  const { label } = matchView(NO_TEAMS, balls);
  return label === "Innings break" || label === "Match over";
}

/** The over the next ball belongs to, and how many of its legal balls are bowled. */
function inPlay(balls: Ball[]): { innings: number; over: number; legal: number } {
  const last = balls.at(-1);
  if (!last) return { innings: 1, over: 1, legal: 0 };
  if (lastInningsEnded(balls)) return { innings: last.innings + 1, over: 1, legal: 0 };
  const legal = balls.filter((b) => b.innings === last.innings && b.over === last.over && isLegal(b)).length;
  if (legal >= BALLS_PER_OVER) return { innings: last.innings, over: last.over + 1, legal: 0 };
  return { innings: last.innings, over: last.over, legal };
}

/**
 * The over open for picks: the one after the over in play, so there is always an over's worth of
 * balls to choose in. It locks when the over in play has bowled its legal balls (ballsToGo).
 */
export function nextOver(balls: Ball[]): { innings: number; over: number; ballsToGo: number } {
  const now = inPlay(balls);
  const ballsToGo = BALLS_PER_OVER - now.legal;
  if (now.over < OVERS_PER_INNINGS) return { innings: now.innings, over: now.over + 1, ballsToGo };
  return { innings: now.innings + 1, over: 1, ballsToGo };
}

/** The runs from an over, extras included; null if none of its balls are here. */
export function runsInOver(balls: Ball[], innings: number, over: number): number | null {
  const these = balls.filter((b) => b.innings === innings && b.over === over);
  return these.length ? these.reduce((sum, b) => sum + b.runs, 0) : null;
}

export type PickState = "open" | "locked" | "scored" | "not bowled";

/** Where a pick stands: waiting for its over, locked while it is bowled, scored, or never bowled. */
export function pickState(pick: Prediction, balls: Ball[]): PickState {
  if (pick.points !== null) return "scored";
  if (balls.some((b) => b.innings === pick.innings && b.over === pick.over)) return "locked";
  const last = balls.at(-1);
  if (!last) return "open";
  const passed = pick.innings < last.innings || (pick.innings === last.innings && lastInningsEnded(balls));
  return passed ? "not bowled" : "open";
}

/** Why a pick scored what it did: 10 for the right bucket, 3 for one either side. */
export function pickNote(points: number): string {
  if (points >= 10) return "Right bucket.";
  if (points > 0) return "One bucket off.";
  return "Two buckets off.";
}
