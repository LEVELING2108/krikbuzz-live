/**
 * Load test for the brief's M3: every fan of a match gets each ball within 1 second.
 *
 *   npm run load-test -- --url https://krikbuzz-live-94js.onrender.com --clients 50 --seconds 120
 *
 * Opens the fans' live connections all at once, records when each receives each ball, then
 * compares that with when the database stored the ball. Balls stored once every fan is connected
 * are timed against the 1 second limit. Balls stored while fans are still connecting can only
 * reach the later ones as missed balls, so they are checked for order but not timed.
 * Needs no login and writes nothing.
 * --clock-offset-ms is how far this computer's clock is ahead of the real time (Windows:
 * w32tm /stripchart /computer:time.windows.com /dataonly /samples:5), so it is taken off the delays.
 */
import { parseArgs } from "node:util";
import { WebSocket } from "ws";
import { loadReport, MAX_DELAY_MS, type Receipt } from "./load-report.js";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    match: { type: "string", default: "demo" },
    clients: { type: "string", default: "50" },
    seconds: { type: "string", default: "120" },
    "clock-offset-ms": { type: "string", default: "0" },
  },
});
const base = values.url.replace(/\/$/, "");
const matchId = values.match;
const clients = Number(values.clients);
const seconds = Number(values.seconds);
const clockOffsetMs = Number(values["clock-offset-ms"]);

interface StoredBall {
  seq: number;
  innings: number;
  over: number;
  ball: number;
  createdAt: string;
}

async function ballsSince(since: number): Promise<StoredBall[]> {
  const res = await fetch(`${base}/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`);
  if (!res.ok) throw new Error(`GET balls answered ${res.status}`);
  return ((await res.json()) as { balls: StoredBall[] }).balls;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Tries a few times, so a moment's network trouble on this computer doesn't waste a whole run. */
async function retried<T>(get: () => Promise<T>, tries = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await get();
    } catch (error) {
      if (attempt === tries) throw error;
      console.error(`Attempt ${attempt} failed (${(error as Error).message}), trying again in 5 s`);
      await sleep(5000);
    }
  }
}

// Start from the newest ball, so the fans' first balls are live ones, not a replay.
const matches = (await (await fetch(`${base}/api/matches`)).json()) as { matches: { id: string; recentSince: number }[] };
const match = matches.matches.find((m) => m.id === matchId);
if (!match) throw new Error(`No match "${matchId}" at ${base}`);
const since = (await ballsSince(match.recentSince)).at(-1)?.seq ?? match.recentSince;

const wsUrl = `${base.replace(/^http/, "ws")}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
const fans: Receipt[][] = [];
const sockets: WebSocket[] = [];
const openedAt: number[] = [];
const started = Date.now();
let opened = 0;
let closedEarly = 0;
let stopping = false;

// A pause in this process would look like a slow server, so time every pause over 100 ms.
const pauses: { at: number; ms: number }[] = [];
let tick = Date.now();
const watch = setInterval(() => {
  const now = Date.now();
  if (now - tick - 20 > 100) pauses.push({ at: now, ms: now - tick - 20 });
  tick = now;
}, 20);

const instances = new Map<string, number>();
console.log(`${clients} fans of "${matchId}" at ${base}, from ball ${since}, for ${seconds} s`);
for (let i = 0; i < clients; i++) {
  const receipts: Receipt[] = [];
  fans.push(receipts);
  const socket = new WebSocket(wsUrl);
  // With G1 on, which of the instances this fan landed on.
  socket.on("upgrade", (response) => {
    const name = String(response.headers["x-instance"] ?? "one instance (no X-Instance header)");
    instances.set(name, (instances.get(name) ?? 0) + 1);
  });
  socket.addEventListener("open", () => {
    opened += 1;
    openedAt[i] = Date.now();
  });
  socket.addEventListener("message", (event) => {
    const receivedAt = Date.now();
    const message = JSON.parse(String(event.data)) as { type: string; seq?: number };
    if (message.type === "ball" && typeof message.seq === "number") receipts.push({ seq: message.seq, receivedAt });
  });
  socket.addEventListener("close", (event) => {
    if (!stopping) {
      closedEarly += 1;
      console.error(`Fan ${i + 1}'s connection closed early: ${event.code} ${event.reason}`);
    }
  });
  sockets.push(socket);
}

await sleep(seconds * 1000);
// Judge only the balls stored by now; wait a moment so the last one reaches every fan.
const until = Math.max(since, ...fans.flat().map((r) => r.seq));
await sleep(3000);
stopping = true;
for (const socket of sockets) socket.close();
clearInterval(watch);

const storedBalls = (await retried(() => ballsSince(since))).filter((ball) => ball.seq <= until);
const stored = storedBalls.map((ball) => ({ seq: ball.seq, storedAt: Date.parse(ball.createdAt) }));
const report = loadReport({ stored, fans, openedAt, clockOffsetMs });
const lastOpened = Math.max(...openedAt.filter((t) => t !== undefined));
const passed = report.passed && opened === clients && closedEarly === 0;

console.log(`
Connections:    ${opened}/${clients} opened, ${closedEarly} closed early, the last ${lastOpened - started} ms after starting
Balls:          ${report.balls} timed, ${report.deliveries} deliveries (seq ${since + 1} to ${until})
Joining:        ${report.joining.balls} stored while fans were connecting: checked for order, not timed (latest ${report.joining.maxDelayMs} ms)
Delay:          median ${report.delayMs.median} ms, 95th percentile ${report.delayMs.p95} ms, max ${report.delayMs.max} ms
Spread:         median ${report.spreadMs.median} ms, max ${report.spreadMs.max} ms (first fan to last, per ball)
Incomplete:     ${report.incompleteFans} fans missed a ball, got one twice or out of order (joining balls included)
Instances:      ${[...instances].map(([name, count]) => `${count} fans on ${name}`).join(", ")}
Clock offset:   ${clockOffsetMs} ms taken off the delays
Result:         ${passed ? "PASS" : "FAIL"} (once all fans are connected, every fan gets every ball, in order, within ${MAX_DELAY_MS} ms)`);

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 23);
for (const slow of report.slowBalls) {
  const ball = storedBalls.find((b) => b.seq === slow.seq)!;
  console.log(
    `Slow ball:      seq ${slow.seq} (innings ${ball.innings}, ${ball.over - 1}.${ball.ball}), stored ${clock(Date.parse(ball.createdAt))} UTC:` +
      ` ${slow.lateFans}/${report.fans} fans got it 1 s or more late, the latest after ${slow.maxDelayMs} ms`,
  );
}
for (const pause of pauses) console.log(`Local pause:    ${pause.ms} ms ending ${clock(pause.at - clockOffsetMs)} UTC (this computer)`);
if (pauses.length === 0) console.log("Local pause:    none over 100 ms (this computer)");
process.exitCode = passed ? 0 : 1;
