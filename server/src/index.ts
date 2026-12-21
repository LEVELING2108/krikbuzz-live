import { createPool } from "./db/pool.js";
import { createLiveServer } from "./server.js";

const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET ?? "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

const { server, hub, simulator } = createLiveServer({ pool: createPool(), jwtSecret });

server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
  simulator.start();
});

// The host sends SIGTERM before replacing this instance during a deploy.
process.once("SIGTERM", async () => {
  await simulator.stop();
  await hub.close();
  process.exit(0);
});
