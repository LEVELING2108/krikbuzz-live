import type { Pool } from "pg";
import type { Ball } from "../matches/balls.js";
import type { InningsSummary } from "./summary.js";

export interface StoredSummary extends InningsSummary {
  innings: number;
}

/** The current and previous match: enough for the feed, as with its balls. */
const RECENT = 4;

export async function hasSummary(pool: Pool, matchId: string, innings: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM innings_summaries WHERE match_id = $1 AND innings = $2",
    [matchId, innings],
  );
  return Boolean(rowCount);
}

/** Stores the summary unless the innings already has one. Returns whether it was stored. */
export async function saveSummary(pool: Pool, matchId: string, innings: number, { summary, highlights }: InningsSummary): Promise<boolean> {
  const { rowCount } = await pool.query(
    `INSERT INTO innings_summaries (match_id, innings, summary, highlights) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING`,
    [matchId, innings, summary, highlights],
  );
  return Boolean(rowCount);
}

/** The latest summaries of a match, newest first. */
export async function listRecentSummaries(pool: Pool, matchId: string): Promise<StoredSummary[]> {
  const { rows } = await pool.query<StoredSummary>(
    `SELECT innings, summary, highlights FROM innings_summaries
     WHERE match_id = $1 ORDER BY innings DESC LIMIT ${RECENT}`,
    [matchId],
  );
  return rows;
}

/** The balls of the match an innings belongs to, up to and including that innings. */
export async function listInningsMatchBalls(pool: Pool, matchId: string, innings: number) {
  const first = innings % 2 === 1 ? innings : innings - 1;
  const { rows } = await pool.query<Pick<Ball, "innings" | "batter" | "bowler" | "runs" | "extraType" | "wicket">>(
    `SELECT innings, batter, bowler, runs, extra_type AS "extraType", wicket FROM balls
     WHERE match_id = $1 AND innings BETWEEN $2 AND $3 ORDER BY seq`,
    [matchId, first, innings],
  );
  return rows;
}
