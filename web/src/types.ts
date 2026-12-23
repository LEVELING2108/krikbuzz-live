/** Shapes the API sends. */

export type MatchStatus = "upcoming" | "live" | "completed";

export interface Match {
  id: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  /** The innings being played now. Innings keep counting up: odd ones are teamA batting. */
  score: { innings: number; runs: number; wickets: number; overs: string; runRate: number };
}

/** The side batting in an innings: the first team in odd innings, the second in even ones. */
export const battingTeam = (match: Pick<Match, "teamA" | "teamB">, innings: number) =>
  innings % 2 === 1 ? match.teamA : match.teamB;
