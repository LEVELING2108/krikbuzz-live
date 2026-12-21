import type { Pool } from "pg";
import { hashPassword } from "../auth/passwords.js";

export interface SeedPasswords {
  admin: string;
  fan: string;
}

/** Creates one admin and two fans. Running it again resets their passwords and roles. */
export async function seedUsers(pool: Pool, passwords: SeedPasswords): Promise<string[]> {
  if (passwords.admin.length < 8 || passwords.fan.length < 8) {
    throw new Error("SEED_ADMIN_PASSWORD and SEED_FAN_PASSWORD must be at least 8 characters");
  }
  const users = [
    { email: "admin@example.com", name: "Match Admin", role: "admin", password: passwords.admin },
    { email: "fan1@example.com", name: "Fan One", role: "fan", password: passwords.fan },
    { email: "fan2@example.com", name: "Fan Two", role: "fan", password: passwords.fan },
  ];
  for (const user of users) {
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, role = EXCLUDED.role`,
      [user.email, await hashPassword(user.password), user.name, user.role],
    );
  }
  return users.map((user) => user.email);
}
