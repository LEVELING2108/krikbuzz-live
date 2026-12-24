/**
 * Reconnect test for the brief's M3: a reconnecting client sends its last seq and gets every
 * missed ball, in order, before live ones.
 *
 *   npm run reconnect-test -- --url https://krikbuzz-live-94js.onrender.com --rounds 10
 *
 * Each round: connect and wait for a live ball, drop the connection, wait until at least 3 balls
 * have been missed, reconnect with the last seq, and check what arrives. Needs no login.
 */
import { parseArgs } from "node:util";
import { checkReconnect } from "./reconnect-check.js";

const { values } = parseArgs({
  options: {
    url: { type: "string", default: "http://localhost:3000" },
    match: { type: "string", default: "demo" },
    rounds: { type: "string", default: "10" },
    missed: { type: "string", default: "3" },
  },
});
const base = values.url.replace(/\/$/, "");
const matchId = encodeURIComponent(values.match);
const rounds = Number(values.rounds);
const toMiss = Number(values.missed);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const wsUrl = (since: number) => `${base.replace(/^http/, "ws")}/ws?matchId=${matchId}&since=${since}`;

async function latestSeq(since: number): Promise<number> {
  const res = await fetch(`${base}/api/matches/${matchId}/balls?since=${since}`);
  if (!res.ok) throw new Error(`GET balls answered ${res.status}`);
  const { balls } = (await res.json()) as { balls: { seq: number }[] };
  return balls.at(-1)?.seq ?? since;
}

/** Connects from `since` and collects ball seqs until `enough` have come, or 20 s pass. */
function collect(since: number, enough: number): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const seqs: number[] = [];
    const socket = new WebSocket(wsUrl(since));
    const done = () => {
      clearTimeout(timer);
      socket.close();
      resolve(seqs);
    };
    const timer = setTimeout(done, 20_000);
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { type: string; seq?: number };
      if (message.type === "ball" && typeof message.seq === "number") seqs.push(message.seq);
      if (seqs.length >= enough) done();
    });
    socket.addEventListener("error", () => reject(new Error("The connection failed")));
  });
}

const { matches } = (await (await fetch(`${base}/api/matches`)).json()) as { matches: { id: string; recentSince: number }[] };
const match = matches.find((m) => m.id === values.match);
if (!match) throw new Error(`No match "${values.match}" at ${base}`);

let passed = 0;
console.log(`${rounds} reconnects to "${values.match}" at ${base}, missing at least ${toMiss} balls each time`);
for (let round = 1; round <= rounds; round++) {
  // Connected and live: the last ball this fan had before its connection dropped.
  const [lastSeq] = await collect(await latestSeq(match.recentSince), 1);
  if (lastSeq === undefined) throw new Error("No live ball arrived within 20 s");

  // Away while the match goes on.
  let missedUpTo = lastSeq;
  while (missedUpTo - lastSeq < toMiss) {
    await sleep(1000);
    missedUpTo = await latestSeq(lastSeq);
  }

  // Back with the last seq: the missed balls, then two live ones.
  const started = Date.now();
  const received = await collect(lastSeq, missedUpTo - lastSeq + 2);
  const result = checkReconnect({ lastSeq, missedUpTo, received });
  if (result.passed) passed += 1;
  console.log(
    `Round ${String(round).padStart(2)}: last seq ${lastSeq}, missed ${result.missed}, got ${received.join(", ")}` +
      ` (${Date.now() - started} ms, 2 live balls included): ${result.passed ? "PASS" : "FAIL"}`,
  );
}

console.log(`\nResult: ${passed}/${rounds} rounds passed (every missed ball, in order, before live ones)`);
process.exitCode = passed === rounds ? 0 : 1;
