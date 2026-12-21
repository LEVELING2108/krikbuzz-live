import { createPool } from "./pool.js";
import { seedUsers } from "./seed.js";

const pool = createPool();
try {
  const emails = await seedUsers(pool, {
    admin: process.env.SEED_ADMIN_PASSWORD ?? "",
    fan: process.env.SEED_FAN_PASSWORD ?? "",
  });
  console.log(`Seeded: ${emails.join(", ")}`);
} finally {
  await pool.end();
}
