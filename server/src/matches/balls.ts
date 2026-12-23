import type { Pool } from "pg";

export interface Ball {
  matchId: string;
  seq: number;
  innings: number;
  /** Counted from 1. */
  over: number;
  /** The legal ball of the over, 1 to 6. A wide or no-ball does not use up its number. */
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

const COLUMNS = `match_id AS "matchId", seq, innings, over, ball, batter, bowler, runs,
  extra_type AS "extraType", wicket, commentary, created_at AS "createdAt"`;

const MAX_SEQ = 2_147_483_647; // Largest value the seq column can hold.

export const SINCE_ERROR = "since must be a whole number, 0 or more";

/** Reads a "since" query value. Missing means from the start; null means invalid. */
export function parseSince(value: unknown): number | null {
  if (value === undefined) return 0;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  return Math.min(Number(value), MAX_SEQ);
}

/** Every ball after the given seq, in order. With a limit, only the first ones. */
export async function listBallsSince(
  pool: Pool,
  matchId: string,
  since: number,
  limit: number | null = null, // In Postgres, LIMIT NULL means no limit.
): Promise<Ball[]> {
  const { rows } = await pool.query<Ball>(
    `SELECT ${COLUMNS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`,
    [matchId, since, limit],
  );
  return rows;
}

/** The seq of the match's last ball, or 0 before the first one. */
export async function latestSeq(pool: Pool, matchId: string): Promise<number> {
  const { rows } = await pool.query<{ seq: number }>(
    "SELECT coalesce(max(seq), 0) AS seq FROM balls WHERE match_id = $1",
    [matchId],
  );
  return rows[0]!.seq;
}

/** The innings now being played, or 1 before the first ball. */
export async function latestInnings(pool: Pool, matchId: string): Promise<number> {
  const { rows } = await pool.query<{ innings: number }>(
    "SELECT coalesce(max(innings), 1) AS innings FROM balls WHERE match_id = $1",
    [matchId],
  );
  return rows[0]!.innings;
}

/** The balls of the match's most recent innings, in order. */
export async function listLatestInnings(pool: Pool, matchId: string): Promise<Ball[]> {
  const { rows } = await pool.query<Ball>(
    `SELECT ${COLUMNS} FROM balls
     WHERE match_id = $1
       AND innings = (SELECT max(innings) FROM balls WHERE match_id = $1)
     ORDER BY seq`,
    [matchId],
  );
  return rows;
}

/**
 * The balls of the match being played now: its first innings, and the second once it has started.
 * The demo's innings keep counting up, and each match starts with an odd one.
 */
export async function listCurrentMatchBalls(pool: Pool, matchId: string): Promise<Ball[]> {
  const { rows } = await pool.query<Ball>(
    `SELECT ${COLUMNS} FROM balls
     WHERE match_id = $1
       AND innings >= (SELECT max(innings) - (max(innings) + 1) % 2 FROM balls WHERE match_id = $1)
     ORDER BY seq`,
    [matchId],
  );
  return rows;
}

/**
 * The since that fetches the previous match and the current one, so a screen can show the last
 * result without downloading the whole history. 0 when there is no earlier match.
 */
export async function recentSince(pool: Pool, matchId: string): Promise<number> {
  // Each match starts with an odd innings; the previous match started two innings before.
  const { rows } = await pool.query<{ since: number }>(
    `SELECT coalesce(min(seq) - 1, 0)::int AS since FROM balls
     WHERE match_id = $1
       AND innings >= (SELECT max(innings) - (max(innings) + 1) % 2 - 2 FROM balls WHERE match_id = $1)`,
    [matchId],
  );
  return rows[0]!.since;
}

/** Stores a ball. Fails if the match already has a ball with this seq. */
export async function insertBall(
  pool: Pool,
  ball: Omit<Ball, "commentary" | "createdAt">,
): Promise<Ball> {
  const { rows } = await pool.query<Ball>(
    `INSERT INTO balls
       (match_id, seq, innings, over, ball, batter, bowler, runs, extra_type, wicket)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING ${COLUMNS}`,
    [ball.matchId, ball.seq, ball.innings, ball.over, ball.ball, ball.batter, ball.bowler,
     ball.runs, ball.extraType, ball.wicket],
  );
  return rows[0]!;
}

export async function setCommentary(
  pool: Pool,
  matchId: string,
  seq: number,
  commentary: string,
): Promise<void> {
  await pool.query("UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2", [
    matchId,
    seq,
    commentary,
  ]);
}
