import { createServer } from "node:http";
import type { Pool } from "pg";
import { createApp } from "./app.js";
import { Hub, type HubOptions } from "./live/hub.js";
import { Simulator, type SimulatorOptions } from "./simulator/simulator.js";

interface Options extends HubOptions, Pick<SimulatorOptions, "intervalMs"> {
  pool: Pool;
  jwtSecret: string;
}

/** Wires the API, the WebSocket hub and the simulator together on one HTTP server. */
export function createLiveServer({ pool, jwtSecret, intervalMs, heartbeatMs }: Options) {
  const simulator = new Simulator(pool, { intervalMs, onBall: (ball) => hub.broadcastBall(ball) });
  const server = createServer(createApp({ pool, jwtSecret, simulator }));
  const hub = new Hub(server, pool, { heartbeatMs });
  return { server, hub, simulator };
}
