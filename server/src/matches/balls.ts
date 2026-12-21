import type { Pool } from "pg";

export interface Ball {
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  /** Everything the delivery adds to the team score, including the wide or no-ball run. */
  runs: number;
  extraType: "wide" | "no-ball" | "bye" | "leg-bye" | "none";
  wicket: boolean;
  commentary: string | null;
  createdAt: Date;
}

const MAX_SEQ = 2_147_483_647; // Largest value the seq column can hold.

/** Reads a "since" query value. Missing means from the start; null means invalid. */
export function parseSince(value: unknown): number | null {
  if (value === undefined) return 0;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  return Math.min(Number(value), MAX_SEQ);
}

/** Every ball after the given seq, in order. */
export async function listBallsSince(pool: Pool, matchId: string, since: number): Promise<Ball[]> {
  const { rows } = await pool.query<Ball>(
    `SELECT match_id AS "matchId", seq, innings, over, ball, batter, bowler, runs,
            extra_type AS "extraType", wicket, commentary, created_at AS "createdAt"
     FROM balls
     WHERE match_id = $1 AND seq > $2
     ORDER BY seq`,
    [matchId, since],
  );
  return rows;
}
