import type { Pool } from "pg";

export interface Match {
  id: string;
  teamA: string;
  teamB: string;
  status: "upcoming" | "live" | "completed";
}

const COLUMNS = `id, team_a AS "teamA", team_b AS "teamB", status`;

export async function listMatches(pool: Pool): Promise<Match[]> {
  const { rows } = await pool.query<Match>(`SELECT ${COLUMNS} FROM matches ORDER BY id`);
  return rows;
}

export async function findMatch(pool: Pool, id: string): Promise<Match | null> {
  const { rows } = await pool.query<Match>(`SELECT ${COLUMNS} FROM matches WHERE id = $1`, [id]);
  return rows[0] ?? null;
}
