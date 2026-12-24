import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, describe, expect, test } from "vitest";
import { createApp } from "../src/app.js";
import { createPool } from "../src/db/pool.js";
import { Simulator } from "../src/simulator/simulator.js";

// A stand-in for web/dist: an index page and one hashed asset.
const webDir = mkdtempSync(join(tmpdir(), "krikbuzz-web-"));
mkdirSync(join(webDir, "assets"));
writeFileSync(join(webDir, "index.html"), "<!doctype html><title>Krikbuzz Live</title>");
writeFileSync(join(webDir, "assets", "index-abc123.js"), "console.log('app')");
afterAll(() => rmSync(webDir, { recursive: true, force: true }));

// These routes never reach the database.
const pool = createPool("postgres://127.0.0.1:1/unreachable");
const simulator = new Simulator(pool);

describe("with the built web app", () => {
  const app = createApp({ pool, jwtSecret: "unused", simulator, webDir });

  test("the home page is the app, never cached", async () => {
    const res = await request(app).get("/");

    expect(res.status).toBe(200);
    expect(res.text).toContain("<title>Krikbuzz Live</title>");
    expect(res.headers["cache-control"]).toBe("no-cache");
  });

  test("a page address the app handles, such as a match's chat, is the app too", async () => {
    const res = await request(app).get("/match/demo/chat?x=1");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.text).toContain("<title>Krikbuzz Live</title>");
    expect(res.headers["cache-control"]).toBe("no-cache");
  });

  test("hashed assets are cached for a year", async () => {
    const res = await request(app).get("/assets/index-abc123.js");

    expect(res.status).toBe(200);
    expect(res.text).toBe("console.log('app')");
    expect(res.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });

  test("a missing asset is a 404, not the app", async () => {
    const res = await request(app).get("/assets/gone-123.js");

    expect(res.status).toBe(404);
  });

  test("an unknown API address is still a JSON 404", async () => {
    const res = await request(app).get("/api/nope");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
  });

  test("the health check still answers", async () => {
    const res = await request(app).get("/api/health");

    expect(res.body).toEqual({ status: "ok" });
  });
});

test("without the built web app, the server is API only", async () => {
  const app = createApp({ pool, jwtSecret: "unused", simulator });
  const res = await request(app).get("/");

  expect(res.status).toBe(404);
});
