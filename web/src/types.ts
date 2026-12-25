/** Shapes the API sends. */

export type MatchStatus = "upcoming" | "live" | "completed";

export interface Match {
  id: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  /** The innings being played now. Innings keep counting up: odd ones are teamA batting. */
  score: { innings: number; runs: number; wickets: number; overs: string; runRate: number };
  /** Ask for balls after this seq to get the last two matches, not the whole history. */
  recentSince: number;
}

/** The side batting in an innings: the first team in odd innings, the second in even ones. */
export const battingTeam = (match: Pick<Match, "teamA" | "teamB">, innings: number) =>
  innings % 2 === 1 ? match.teamA : match.teamB;

/** A fan's place on a match's leaderboard. Tied fans share a rank. */
export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  /** Picks in the right bucket. */
  correct: number;
}

/** A fan chat message. */
export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt: string;
}

/** An AI summary of a finished innings, written once from its computed facts. */
export interface InningsSummary {
  innings: number;
  summary: string;
  highlights: string[];
}
