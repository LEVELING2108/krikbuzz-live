import type { InningsSummary } from "./types";

/**
 * The scoreboard and feed, worked out from the balls alone. The same rules as the server's
 * simulator and scoreboard (server/src/simulator/engine.ts, server/src/matches/): the web app is a
 * separate package, so it keeps its own copy, tested on its own.
 */

export interface Ball {
  matchId: string;
  seq: number;
  innings: number;
  /** Counted from 1. */
  over: number;
  /** The legal ball of the over, 1 to 6. A wide or no-ball keeps the number of the ball still to come. */
  ball: number;
  batter: string;
  bowler: string;
  /** Everything the delivery adds to the score, the wide or no-ball run included. */
  runs: number;
  extraType: "wide" | "no-ball" | "bye" | "leg-bye" | "none";
  wicket: boolean;
  /** Null until the commentary line arrives. */
  commentary: string | null;
  createdAt: string;
}

type Teams = { teamA: string; teamB: string };

export const OVERS_PER_INNINGS = 10;
export const BALLS_PER_OVER = 6;
export const WICKETS_PER_INNINGS = 10;

export const isLegal = (ball: Pick<Ball, "extraType">) => ball.extraType !== "wide" && ball.extraType !== "no-ball";
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The side batting in an innings: the first team in odd innings, the second in even ones. */
export const battingTeam = (teams: Teams, innings: number) => (innings % 2 === 1 ? teams.teamA : teams.teamB);
const bowlingTeam = (teams: Teams, innings: number) => battingTeam(teams, innings + 1);

interface Total {
  runs: number;
  wickets: number;
  legalBalls: number;
}

function total(balls: Ball[]): Total {
  return {
    runs: balls.reduce((sum, ball) => sum + ball.runs, 0),
    wickets: balls.filter((ball) => ball.wicket).length,
    legalBalls: balls.filter(isLegal).length,
  };
}

const oversText = (legalBalls: number) => `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
const runRate = ({ runs, legalBalls }: Total) => (legalBalls ? (runs * BALLS_PER_OVER) / legalBalls : 0).toFixed(2);

/** Whether an innings is over: all out, out of overs, or (in a chase) past the target. */
function finished(innings: Total, target: number | null): boolean {
  return (
    innings.wickets >= WICKETS_PER_INNINGS ||
    innings.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER ||
    (target !== null && innings.runs >= target)
  );
}

/** The balls of each innings, oldest innings first. */
function byInnings(balls: Ball[]): [number, Ball[]][] {
  const groups = new Map<number, Ball[]>();
  for (const ball of balls) groups.set(ball.innings, [...(groups.get(ball.innings) ?? []), ball]);
  return [...groups.entries()].sort(([a], [b]) => a - b);
}

/**
 * The balls of the match being played and the match before it, the same ones the first load
 * fetches, so a page left open does not keep every ball forever. Innings 1 and 2 are one match,
 * 3 and 4 the next, and so on.
 */
export function recentBalls(balls: Ball[]): Ball[] {
  const latest = balls.reduce((most, ball) => Math.max(most, ball.innings), 0);
  const firstKept = latest - ((latest + 1) % 2) - 2;
  return balls.filter((ball) => ball.innings >= firstKept);
}

/** How a match ended, from its two innings, such as "India won by 7 runs". */
function resultText(teams: Teams, first: number, batFirst: Total, chase: Total): string {
  if (chase.runs > batFirst.runs) {
    return `${battingTeam(teams, first + 1)} won by ${plural(WICKETS_PER_INNINGS - chase.wickets, "wicket")}`;
  }
  if (chase.runs === batFirst.runs) return "Match tied";
  return `${battingTeam(teams, first)} won by ${plural(batFirst.runs - chase.runs, "run")}`;
}

/** "7.5": the over and ball as fans count them, the over from 0. */
export const overLabel = (ball: Pick<Ball, "over" | "ball">) => `${ball.over - 1}.${ball.ball}`;

export interface Badge {
  text: string;
  kind: "dot" | "four" | "six" | "wicket" | "extra";
  /** What a screen reader says for it. */
  spoken: string;
}

const EXTRAS = {
  wide: ["Wd", "Wide"],
  "no-ball": ["Nb", "No-ball"],
  bye: ["B", "Bye"],
  "leg-bye": ["Lb", "Leg-bye"],
} as const;

/** The round badge for a ball: its outcome in a word or number, never colour alone. */
export function badge(ball: Pick<Ball, "runs" | "extraType" | "wicket">): Badge {
  if (ball.wicket) return { text: "W", kind: "wicket", spoken: "Wicket" };
  if (ball.extraType !== "none") {
    const [text, name] = EXTRAS[ball.extraType];
    return { text, kind: "extra", spoken: `${name}, ${plural(ball.runs, "run")}` };
  }
  if (ball.runs === 4) return { text: "4", kind: "four", spoken: "Four" };
  if (ball.runs === 6) return { text: "6", kind: "six", spoken: "Six" };
  return { text: String(ball.runs), kind: "dot", spoken: ball.runs === 0 ? "No run" : plural(ball.runs, "run") };
}

export interface MatchView {
  label: "1st innings" | "2nd innings" | "Innings break" | "Match over";
  battingTeam: string;
  score: string;
  overs: string;
  runRate: string;
  /** "Target 168 · Need 118 off 73", "India bat first · Australia bowl", or how it stands between innings. */
  situation: string;
  batter: string | null;
  bowler: string | null;
  /** The balls of the over in progress, or of the one just finished. */
  thisOver: Ball[];
  /** Whether the match has finished. */
  over: boolean;
}

/** The scoreboard for the match being played: the latest one in the balls given. */
export function matchView(teams: Teams, balls: Ball[]): MatchView {
  const last = balls.at(-1);
  const innings = last?.innings ?? 1;
  const first = innings % 2 === 1 ? innings : innings - 1; // Each match starts with an odd innings.
  const these = balls.filter((ball) => ball.innings === innings);
  const now = total(these);
  const firstTotal = total(balls.filter((ball) => ball.innings === first));
  const target = innings === first ? null : firstTotal.runs + 1;
  const ended = last ? finished(now, target) : false;

  const batting = battingTeam(teams, innings);
  const bowling = bowlingTeam(teams, innings);
  let label: MatchView["label"] = innings === first ? "1st innings" : "2nd innings";
  let situation = `${batting} bat first · ${bowling} bowl`;
  if (target !== null) {
    const ballsLeft = OVERS_PER_INNINGS * BALLS_PER_OVER - now.legalBalls;
    situation = `Target ${target} · Need ${target - now.runs} off ${ballsLeft}`;
  }
  if (ended && target === null) {
    label = "Innings break";
    situation = `${bowling} need ${now.runs + 1} to win`;
  } else if (ended) {
    label = "Match over";
    situation = resultText(teams, first, firstTotal, now);
  }

  return {
    label,
    battingTeam: batting,
    score: `${now.runs}/${now.wickets}`,
    overs: `${oversText(now.legalBalls)} / ${OVERS_PER_INNINGS} ov`,
    runRate: `RR ${runRate(now)}`,
    situation,
    batter: last?.batter ?? null,
    bowler: last?.bowler ?? null,
    thisOver: last ? these.filter((ball) => ball.over === last.over) : [],
    over: ended && target !== null,
  };
}

export type FeedItem =
  | { kind: "ball"; key: string; ball: Ball }
  | { kind: "over"; key: string; text: string }
  | { kind: "innings"; key: string; text: string }
  | { kind: "break"; key: string; title: string; text: string }
  | { kind: "result"; key: string; text: string; detail: string }
  | { kind: "summary"; key: string; title: string; summary: string; highlights: string[] };

/**
 * The feed, newest first: each ball, a row at the end of each over, where each innings began, the
 * score at each innings break and each match's result.
 */
export function feedItems(teams: Teams, balls: Ball[], summaries: InningsSummary[] = []): FeedItem[] {
  const items: FeedItem[] = [];
  const totals = new Map<number, Total>();
  const summaryOf = new Map(summaries.map((s) => [s.innings, s]));

  for (const [innings, these] of byInnings(balls)) {
    const team = battingTeam(teams, innings);
    items.push({ kind: "innings", key: `innings-${innings}`, text: `${team} innings` });
    let legal = 0;
    for (const ball of these) {
      items.push({ kind: "ball", key: `ball-${ball.seq}`, ball });
      if (isLegal(ball) && ++legal % BALLS_PER_OVER === 0) {
        const runs = these.filter((b) => b.over === ball.over).reduce((sum, b) => sum + b.runs, 0);
        items.push({ kind: "over", key: `over-${innings}-${ball.over}`, text: `End of over ${ball.over} · ${plural(runs, "run")}` });
      }
    }

    const done = total(these);
    totals.set(innings, done);
    // Pushed before the break or result, so it shows just below it, newest first.
    const summary = summaryOf.get(innings);
    if (summary) {
      items.push({
        kind: "summary", key: `summary-${innings}`, title: `${team} innings summary`,
        summary: summary.summary, highlights: summary.highlights,
      });
    }
    const chasing = innings % 2 === 0;
    const batFirst = totals.get(innings - 1);
    if (!chasing && finished(done, null)) {
      items.push({
        kind: "break", key: `break-${innings}`,
        title: `${team} innings · ${done.runs}/${done.wickets}`,
        text: `${bowlingTeam(teams, innings)} need ${done.runs + 1} to win`,
      });
    } else if (chasing && batFirst && finished(done, batFirst.runs + 1)) {
      items.push({
        kind: "result", key: `result-${innings}`,
        text: resultText(teams, innings - 1, batFirst, done),
        detail: `${battingTeam(teams, innings - 1)} ${batFirst.runs}/${batFirst.wickets} · ${team} ${done.runs}/${done.wickets}`,
      });
    }
  }
  return items.reverse();
}

/**
 * What screen readers hear after the latest ball: fours, sixes, wickets, the end of each over, the
 * innings break and the result, each with the score. Null for any other ball, so a ball every two
 * seconds doesn't talk over everything else.
 */
export function announcement(teams: Teams, balls: Ball[]): string | null {
  const last = balls.at(-1);
  if (!last) return null;
  const view = matchView(teams, balls);
  const events: string[] = [];
  const { kind, spoken } = badge(last);
  if (kind === "wicket") events.push(`Wicket! ${overLabel(last)}, ${last.bowler} to ${last.batter}`);
  else if (kind === "four" || kind === "six") events.push(`${spoken}, ${overLabel(last)}`);
  if (isLegal(last) && last.ball === BALLS_PER_OVER) {
    const runs = balls.filter((b) => b.innings === last.innings && b.over === last.over).reduce((sum, b) => sum + b.runs, 0);
    events.push(`End of over ${last.over}: ${plural(runs, "run")}`);
  }
  const ended = view.label === "Innings break" || view.label === "Match over";
  if (!events.length && !ended) return null;

  const [runs, wickets] = view.score.split("/");
  const score = Number(wickets) >= WICKETS_PER_INNINGS ? `${view.battingTeam} ${runs} all out` : `${view.battingTeam} ${runs} for ${wickets}`;
  const parts = [...events, score];
  if (view.label === "Innings break") parts.push(`Innings break: ${view.situation}`);
  if (view.label === "Match over") parts.push(view.situation);
  return `${parts.join(". ")}.`;
}
