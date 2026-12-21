import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";
import { Simulator } from "../src/simulator/simulator.js";

test("GET /api/health returns status ok without needing the database", async () => {
  const pool = createPool("postgres://127.0.0.1:1/unreachable");
  const app = createApp({ pool, jwtSecret: "unused", simulator: new Simulator(pool) });
  const res = await request(app).get("/api/health");

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "ok" });
});
