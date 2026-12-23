import type { Pool } from "pg";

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

const COLUMNS = `match_id AS "matchId", innings, over, bucket, points`;

export type PredictionResult = { prediction: Prediction } | { error: "locked" | "duplicate" };

/** Stores a prediction, unless the over has started or the fan already predicted it. */
export async function createPrediction(
  pool: Pool,
  userId: number,
  prediction: Pick<Prediction, "matchId" | "innings" | "over" | "bucket">,
): Promise<PredictionResult> {
  const { matchId, innings, over, bucket } = prediction;
  const { rows } = await pool.query<Prediction>(
    // One statement, so a ball stored between a check and the insert cannot slip through.
    `INSERT INTO predictions (user_id, match_id, innings, over, bucket)
     SELECT $1, $2, $3, $4, $5
     WHERE NOT EXISTS (
       SELECT 1 FROM balls WHERE match_id = $2 AND (innings, over) >= ($3, $4)
     )
     -- The primary key allows one prediction per fan per over.
     ON CONFLICT (user_id, match_id, innings, over) DO NOTHING
     RETURNING ${COLUMNS}`,
    [userId, matchId, innings, over, bucket],
  );
  if (rows[0]) return { prediction: rows[0] };

  const existing = await pool.query(
    "SELECT 1 FROM predictions WHERE user_id = $1 AND match_id = $2 AND innings = $3 AND over = $4",
    [userId, matchId, innings, over],
  );
  return { error: existing.rowCount ? "duplicate" : "locked" };
}

/** How many of a fan's predictions are listed: more than two matches' worth of overs. */
export const MY_PREDICTIONS_LIMIT = 50;

/** A fan's predictions for a match, newest over first. */
export async function listMyPredictions(pool: Pool, userId: number, matchId: string): Promise<Prediction[]> {
  const { rows } = await pool.query<Prediction>(
    `SELECT ${COLUMNS} FROM predictions
     WHERE user_id = $1 AND match_id = $2
     ORDER BY innings DESC, over DESC
     LIMIT ${MY_PREDICTIONS_LIMIT}`,
    [userId, matchId],
  );
  return rows;
}
