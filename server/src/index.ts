import { createServer } from "node:http";
import { createApp } from "./app.js";
import { createPool } from "./db/pool.js";

const port = Number(process.env.PORT) || 3000;
const jwtSecret = process.env.JWT_SECRET ?? "";
if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");

const server = createServer(createApp({ pool: createPool(), jwtSecret }));

server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
