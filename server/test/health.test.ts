import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../src/app.js";

test("GET /api/health returns status ok", async () => {
  const res = await request(createApp()).get("/api/health");

  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: "ok" });
});
