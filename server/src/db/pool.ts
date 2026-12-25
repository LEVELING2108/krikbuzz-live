import pg from "pg";

// Two instances overlap during a deploy, and small database plans allow about 20 connections.
const MAX_CONNECTIONS = 8;

/** Set `ca` when the database uses its own certificate authority, as Aiven does. */
export function createPool(
  connectionString = process.env.DATABASE_URL,
  ca = process.env.DATABASE_CA_CERT,
  max = MAX_CONNECTIONS,
): pg.Pool {
  if (!connectionString) throw new Error("DATABASE_URL is not set");

  const pool = new pg.Pool({ max, ...connection(connectionString, ca) });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (error) => console.error("Idle database connection failed:", error.message));
  return pool;
}

function connection(connectionString: string, ca?: string): pg.PoolConfig {
  if (!ca) return { connectionString };
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode"); // It would override the certificate below.
  return { connectionString: url.href, ssl: { ca } };
}
