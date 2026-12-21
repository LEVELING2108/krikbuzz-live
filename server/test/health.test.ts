import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";

test("GET /api/health returns status ok without needing the database", async () => {
  const pool = createPool("postgres://127.0.0.1:1/unreachable");
  const res = await request(createApp({ pool, jwtSecret: "unused" })).get("/api/health");

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "ok" });
});
