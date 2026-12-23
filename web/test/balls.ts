import type { Ball } from "../src/match";

let seq = 0;
/** A ball for tests. Overs are numbered from 1 and `ball` is the legal ball of the over, as stored. */
export function ball(
  innings: number, over: number, number: number, runs: number,
  extra: Ball["extraType"] = "none", wicket = false, commentary: string | null = `Line ${seq + 1}`,
): Ball {
  seq += 1;
  return {
    matchId: "demo", seq, innings, over, ball: number, batter: innings % 2 ? "Aarav Mehta" : "Jack Hollis",
    bowler: innings % 2 ? "Max Thornton" : "Karan Gill", runs, extraType: extra, wicket, commentary,
    createdAt: "2026-12-24T10:00:00.000Z",
  };
}

/** Bowls an over's worth of balls from (over, ball), one ball per outcome: a number is runs, "W" a wicket. */
export function balls(innings: number, outcomes: (number | "W" | "wd")[], startOver = 1, startBall = 1): Ball[] {
  let over = startOver;
  let number = startBall;
  return outcomes.map((outcome) => {
    if (outcome === "wd") return ball(innings, over, number, 1, "wide");
    const made = outcome === "W" ? ball(innings, over, number, 0, "none", true) : ball(innings, over, number, outcome);
    number += 1;
    if (number > 6) [over, number] = [over + 1, 1];
    return made;
  });
}
