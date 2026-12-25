import cluster from "node:cluster";
import { redisReachable } from "./live/redis.js";

// G1: with REDIS_URL set, this process starts 2 instances of the server on the same port. Node
// shares the port between them, handing each new connection to one of them in turn, and Redis
// carries every message for fans between them (see live/redis.ts). Without REDIS_URL, it runs
// one instance, as before: deleting REDIS_URL turns G1 off.
const INSTANCES = 2;

// Redis down at start-up must not keep the live link down: start one instance without it instead.
if (process.env.REDIS_URL && cluster.isPrimary && !(await redisReachable(process.env.REDIS_URL, 10_000))) {
  console.error("Redis did not answer within 10 s: starting one instance without it");
  delete process.env.REDIS_URL;
}

if (process.env.REDIS_URL && cluster.isPrimary) {
  // Take turns, as Node already does on Linux: on Windows it leaves the choice to the system,
  // which tends to give every connection to the same instance.
  cluster.schedulingPolicy = cluster.SCHED_RR;
  let stopping = false;
  console.log(`Starting ${INSTANCES} instances that share Redis`);
  for (let i = 0; i < INSTANCES; i++) cluster.fork();

  cluster.on("exit", (worker, code, signal) => {
    if (stopping) {
      if (Object.keys(cluster.workers ?? {}).length === 0) process.exit(0);
      return;
    }
    // The other instance keeps serving and takes over the simulator; this one comes back.
    console.error(`Instance ${worker.process.pid} stopped (${signal ?? code}); starting another`);
    cluster.fork();
  });

  // The host sends SIGTERM before replacing this service during a deploy: pass it on, so each
  // instance closes its connections cleanly.
  process.once("SIGTERM", () => {
    stopping = true;
    for (const worker of Object.values(cluster.workers ?? {})) worker?.process.kill("SIGTERM");
    setTimeout(() => process.exit(0), 5000).unref();
  });
} else {
  await import("./instance.js");
}
