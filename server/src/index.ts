import { createServer } from "node:http";
import { createApp } from "./app.js";
import { createPool } from "./db/pool.js";
import { Simulator } from "./simulator/simulator.js";

const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET ?? "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

const pool = createPool();
const simulator = new Simulator(pool);
const server = createServer(createApp({ pool, jwtSecret, simulator }));

server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
  simulator.start();
});

// The host sends SIGTERM before replacing this instance during a deploy.
process.once("SIGTERM", async () => {
  await simulator.stop();
  process.exit(0);
});
