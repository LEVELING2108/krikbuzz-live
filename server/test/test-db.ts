import { randomUUID } from "node:crypto";
import pg from "pg";
import { createPool } from "../src/db/pool.js";

// Deliberately ignores DATABASE_URL so tests can never touch a real database.
const url = process.env.TEST_DATABASE_URL || "postgres://krikbuzz@127.0.0.1:5442/krikbuzz";

/** Gives a test file its own empty schema, so files can run in parallel. */
export async function createTestDb(): Promise<{ pool: pg.Pool; close: () => Promise<void> }> {
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = createPool(url, "");
  await admin.query(`CREATE SCHEMA ${schema}`);

  const scoped = new URL(url);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const pool = createPool(scoped.href, "");

  return {
    pool,
    close: async () => {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    },
  };
}
