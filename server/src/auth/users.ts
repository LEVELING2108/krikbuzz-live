import type { Pool } from "pg";

export type Role = "fan" | "admin";

/** The user as sent to clients: never includes the password hash. */
export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Creates a fan. Returns null if the email is already taken. */
export async function createFan(
  pool: Pool,
  fan: { email: string; passwordHash: string; name: string },
): Promise<User | null> {
  const { rows } = await pool.query<User>(
    `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING
     RETURNING id, email, name, role`,
    [fan.email, fan.passwordHash, fan.name],
  );
  return rows[0] ?? null;
}

export async function findUserById(pool: Pool, id: number): Promise<User | null> {
  const { rows } = await pool.query<User>("SELECT id, email, name, role FROM users WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function findLogin(
  pool: Pool,
  email: string,
): Promise<{ user: User; passwordHash: string } | null> {
  const { rows } = await pool.query<User & { password_hash: string }>(
    "SELECT id, email, name, role, password_hash FROM users WHERE email = $1",
    [email],
  );
  if (!rows[0]) return null;
  const { password_hash: passwordHash, ...user } = rows[0];
  return { user, passwordHash };
}
