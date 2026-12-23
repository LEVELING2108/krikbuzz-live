import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import { migrate } from "../src/db/migrate.js";
import { createLiveServer } from "../src/server.js";
import { createTestDb } from "./test-db.js";

let db: Awaited<ReturnType<typeof createTestDb>>;
let live: ReturnType<typeof createLiveServer>;
let fans: Fan[] = [];
/** Set by a test to act at the exact moment the hub reads missed balls. */
let duringReplay: { beforeRead?: () => Promise<void>; afterRead?: () => Promise<void> } = {};

beforeAll(async () => {
  db = await createTestDb();
  await migrate(db.pool);
});

/** The real pool, with a pause point around the replay query. */
function pausablePool(pool: Pool): Pool {
  return new Proxy(pool, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== "query") return typeof value === "function" ? value.bind(target) : value;
      return async (sql: string, params?: unknown[]) => {
        const isReplay = sql.includes("seq > $2");
        const { beforeRead, afterRead } = duringReplay;
        if (isReplay) await beforeRead?.();
        const result = await target.query(sql, params);
        if (isReplay) await afterRead?.();
        return result;
      };
    },
  });
}

async function startServer(heartbeatMs?: number) {
  live = createLiveServer({ pool: pausablePool(db.pool), jwtSecret: "unused", heartbeatMs });
  await new Promise<void>((resolve) => live.server.listen(0, "127.0.0.1", resolve));
}

async function stopServer() {
  await live.simulator.stop();
  fans.forEach((fan) => fan.socket.terminate());
  fans = [];
  await live.hub.close();
  live.server.closeAllConnections();
  await new Promise((resolve) => live.server.close(resolve));
}

beforeEach(async () => {
  duringReplay = {};
  await db.pool.query("DELETE FROM balls");
  await startServer();
});
afterEach(stopServer);

afterAll(() => db?.close());

/** A connected client that records what it receives. */
class Fan {
  readonly balls: { type: string; seq: number }[] = [];
  readonly receivedAt: number[] = [];
  readonly socket: WebSocket;
  readonly closed: Promise<{ code: number; reason: string }>;
  private readonly opened: Promise<unknown>;

  constructor(query: string, options: WebSocket.ClientOptions = {}) {
    const { port } = live.server.address() as AddressInfo;
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`, options);
    this.socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type !== "ball") return; // Commentary and other updates are not balls.
      this.balls.push(message);
      this.receivedAt.push(performance.now());
    });
    this.socket.on("error", () => {});
    this.opened = new Promise((resolve, reject) => {
      this.socket.once("open", resolve).once("error", reject);
    });
    this.closed = new Promise((resolve) => {
      this.socket.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
    });
    fans.push(this);
  }

  async waitForOpen(): Promise<this> {
    await this.opened;
    return this;
  }

  get seqs(): number[] {
    return this.balls.map((ball) => ball.seq);
  }

  async waitFor(count: number): Promise<void> {
    await expect.poll(() => this.balls.length, { timeout: 5000, interval: 5 }).toBeGreaterThanOrEqual(count);
  }
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const bowl = async (count: number) => {
  for (let i = 0; i < count; i++) await live.simulator.step();
};

test("50 fans each get every ball, in order, within a second", async () => {
  const crowd = range(1, 50).map(() => new Fan("matchId=demo&since=0"));
  await Promise.all(crowd.map((fan) => fan.waitForOpen()));

  const bowledAt: number[] = [];
  for (let i = 0; i < 5; i++) {
    bowledAt.push(performance.now());
    await live.simulator.step();
  }
  await Promise.all(crowd.map((fan) => fan.waitFor(5)));

  for (const fan of crowd) {
    expect(fan.balls).toHaveLength(5);
    expect(fan.seqs).toEqual([1, 2, 3, 4, 5]);
    fan.receivedAt.forEach((at, i) => expect(at - bowledAt[i]!).toBeLessThan(1000));
  }
});

test("a reconnecting fan gets every missed ball, in order, before live ones", async () => {
  await bowl(3);
  const fan = await new Fan("matchId=demo&since=0").waitForOpen();
  await fan.waitFor(3);
  fan.socket.terminate();
  await bowl(4);

  const back = await new Fan(`matchId=demo&since=${fan.seqs.at(-1)}`).waitForOpen();
  await bowl(2);
  await back.waitFor(6);
  expect(back.seqs).toEqual([4, 5, 6, 7, 8, 9]);
});

test("no ball is lost, repeated or out of order when balls are bowled during a long replay", async () => {
  await db.pool.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batter, bowler, runs)
     SELECT 'demo', n, 1, 1, 1, 'Batter', 'Bowler', 0 FROM generate_series(1, 1200) n`,
  );
  // Joining at different moments makes some fans overlap the replay with live balls.
  const bowling = bowl(40);
  const crowd: Fan[] = [];
  for (let i = 0; i < 15; i++) {
    crowd.push(new Fan(`matchId=demo&since=${i * 40}`));
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
  await bowling;
  await Promise.all(crowd.map((fan, i) => fan.waitFor(1240 - i * 40)));
  crowd.forEach((fan, i) => expect(fan.seqs).toEqual(range(i * 40 + 1, 1240)));
});

test("a ball bowled just before or just after the replay is read arrives exactly once", async () => {
  await bowl(2);
  // Ball 3 is both read by the replay and broadcast live; ball 4 is only broadcast.
  duringReplay = { beforeRead: () => bowl(1), afterRead: () => bowl(1) };
  const fan = await new Fan("matchId=demo&since=1").waitForOpen();
  await fan.waitFor(3);
  duringReplay = {};
  await bowl(1);
  await fan.waitFor(4);
  expect(fan.seqs).toEqual([2, 3, 4, 5]);
});

test("without since, a new fan gets only the balls bowled from now on", async () => {
  await bowl(3);
  const fan = await new Fan("matchId=demo").waitForOpen();
  await bowl(2);
  await fan.waitFor(2);
  expect(fan.seqs).toEqual([4, 5]);
});

test("a since ahead of the match still gets live balls", async () => {
  await bowl(3);
  const fan = await new Fan("matchId=demo&since=999").waitForOpen();
  await bowl(2);
  await fan.waitFor(2);
  expect(fan.seqs).toEqual([4, 5]);
});

test.each([
  ["matchId=nope", "Match not found"],
  ["since=0", "Match not found"],
  ["matchId=demo&since=abc", "since must be a whole number, 0 or more"],
])("%s is closed with a reason", async (query, reason) => {
  expect(await new Fan(query).closed).toEqual({ code: 1008, reason });
});

test("fans of another match do not get demo balls", async () => {
  await db.pool.query(
    "INSERT INTO matches (id, team_a, team_b, status) VALUES ('other', 'A', 'B', 'live') ON CONFLICT DO NOTHING",
  );
  const other = await new Fan("matchId=other&since=0").waitForOpen();
  const demo = await new Fan("matchId=demo&since=0").waitForOpen();
  await bowl(2);
  await demo.waitFor(2);
  expect(other.seqs).toEqual([]);
});

test("a connection that stops answering is dropped, and a healthy one is kept", async () => {
  await stopServer();
  await startServer(100);
  const dead = await new Fan("matchId=demo", { autoPong: false }).waitForOpen();
  const healthy = await new Fan("matchId=demo").waitForOpen();
  expect((await dead.closed).code).toBe(1006);
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(healthy.socket.readyState).toBe(WebSocket.OPEN);
});

test("a database error during replay asks the fan to reconnect", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  duringReplay = { beforeRead: () => Promise.reject(new Error("test failure")) };
  expect((await new Fan("matchId=demo&since=0").closed).code).toBe(1011);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

test("closing the hub tells fans the server is going away", async () => {
  const fan = await new Fan("matchId=demo").waitForOpen();
  await live.hub.close();
  expect((await fan.closed).code).toBe(1001);
});
