import type { Pool } from "pg";

export interface ChatMessage {
  id: number;
  userId: number;
  name: string;
  text: string;
  createdAt: Date;
}

const COLUMNS = `m.id, m.user_id AS "userId", u.name, m.text, m.created_at AS "createdAt"`;

export async function saveMessage(
  pool: Pool,
  message: { matchId: string; userId: number; text: string },
): Promise<ChatMessage> {
  const { rows } = await pool.query<ChatMessage>(
    `WITH m AS (
       INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING *
     )
     SELECT ${COLUMNS} FROM m JOIN users u ON u.id = m.user_id`,
    [message.matchId, message.userId, message.text],
  );
  return rows[0]!;
}

/** The latest messages of a match, oldest first. */
export async function recentMessages(pool: Pool, matchId: string, limit = 50): Promise<ChatMessage[]> {
  const { rows } = await pool.query<ChatMessage>(
    `SELECT * FROM (
       SELECT ${COLUMNS} FROM chat_messages m JOIN users u ON u.id = m.user_id
       WHERE m.match_id = $1 ORDER BY m.id DESC LIMIT $2
     ) latest ORDER BY id`,
    [matchId, limit],
  );
  return rows;
}
