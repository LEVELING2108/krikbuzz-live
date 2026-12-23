import type { Pool } from "pg";
import { WICKETS_PER_INNINGS } from "../simulator/engine.js";
import { BUCKETS, type Bucket } from "./predictions.js";

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

/** 10 for the right bucket, 3 for a neighbouring bucket on either side, otherwise 0. */
export function pointsFor(bucket: Bucket, runs: number): number {
  const actual = BUCKETS.indexOf(bucketFor(runs));
  const guessed = BUCKETS.indexOf(bucket);
  if (guessed === actual) return 10;
  if (Math.abs(guessed - actual) === 1) return 3;
  return 0;
}

export interface LeaderboardRow {
  rank: number;
  userId: number;
  name: string;
  points: number;
  /** Picks that scored 10: the right bucket. */
  correct: number;
}

/**
 * Scores every prediction whose over has ended: after its sixth legal ball, at the tenth
 * wicket of the innings, or once a later over has begun. Returns how many were scored.
 */
export async function scoreFinishedOvers(pool: Pool, matchId: string): Promise<number> {
  // Only overs that still have unscored predictions are looked at, so this stays quick.
  const { rows: overs } = await pool.query<{ innings: number; over: number; runs: number }>(
    `SELECT p.innings, p.over, sum(b.runs)::int AS runs
     FROM (SELECT DISTINCT innings, over FROM predictions
           WHERE match_id = $1 AND points IS NULL) p
     JOIN balls b ON b.match_id = $1 AND b.innings = p.innings AND b.over = p.over
     GROUP BY p.innings, p.over
     HAVING count(*) FILTER (WHERE b.extra_type NOT IN ('wide', 'no-ball')) = 6
         OR (SELECT count(*) FROM balls w
             WHERE w.match_id = $1 AND w.innings = p.innings AND w.wicket) = $2
         OR EXISTS (SELECT 1 FROM balls later
                    WHERE later.match_id = $1 AND (later.innings, later.over) > (p.innings, p.over))`,
    [matchId, WICKETS_PER_INNINGS],
  );

  let scored = 0;
  for (const { innings, over, runs } of overs) {
    const points = BUCKETS.map((bucket) => pointsFor(bucket, runs));
    // "points IS NULL" makes this safe to run twice, for example from two instances.
    const { rowCount } = await pool.query(
      `UPDATE predictions
       SET points = CASE bucket WHEN '0-5' THEN $4::int WHEN '6-10' THEN $5::int ELSE $6::int END
       WHERE match_id = $1 AND innings = $2 AND over = $3 AND points IS NULL`,
      [matchId, innings, over, ...points],
    );
    scored += rowCount ?? 0;
  }
  return scored;
}

/** Every fan who has predicted in the match, best first. Tied fans share a rank. */
export async function leaderboard(pool: Pool, matchId: string): Promise<LeaderboardRow[]> {
  const { rows } = await pool.query<LeaderboardRow>(
    `SELECT (rank() OVER (ORDER BY sum(coalesce(p.points, 0)) DESC))::int AS rank,
            u.id AS "userId", u.name, sum(coalesce(p.points, 0))::int AS points,
            (count(*) FILTER (WHERE p.points = 10))::int AS correct
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, u.name, u.id
     LIMIT 100`,
    [matchId],
  );
  return rows;
}
