import { createServer } from "node:http";
import type { Pool } from "pg";
import { createCommentator, templateLine } from "./ai/commentary.js";
import type { Generate } from "./ai/generate.js";
import { createApp } from "./app.js";
import type { Moderator } from "./chat/moderation.js";
import { Hub, type HubOptions } from "./live/hub.js";
import { setCommentary, type Ball } from "./matches/balls.js";
import { leaderboard, scoreFinishedOvers } from "./predictions/scoring.js";
import { Simulator, type SimulatorOptions } from "./simulator/simulator.js";
import { findMatch } from "./matches/matches.js";
import { hasSummary, listInningsMatchBalls, saveSummary } from "./summary/store.js";
import { createSummarizer, summaryFacts, type InningsSummary, type SummaryFacts } from "./summary/summary.js";

interface Options extends HubOptions, Pick<SimulatorOptions, "intervalMs" | "random"> {
  pool: Pool;
  jwtSecret: string;
  moderator?: Moderator;
  /** Answers "Ask the match" questions. */
  ai?: Generate | null;
  /** Writes the commentary line for a ball. Must not throw. */
  commentate?: (ball: Ball) => Promise<string>;
  /**
   * Writes AI lines for balls that only have the template, in one call, by seq. Must not throw.
   * Without it those balls keep the template.
   */
  commentateBatch?: (balls: Ball[]) => Promise<Map<number, string>>;
  /** The most balls sent in one batch. An innings is sent when it ends, or once this many wait. */
  batchSize?: number;
  /** Sums up an innings once it ends. Must not throw. */
  summarize?: (facts: SummaryFacts) => Promise<InningsSummary>;
  /** The built web app, served alongside the API. */
  webDir?: string | null;
}

/** Wires the API, the WebSocket hub and the simulator together on one HTTP server. */
export function createLiveServer({
  pool,
  jwtSecret,
  intervalMs,
  random,
  heartbeatMs,
  moderator,
  ai = null,
  commentate = createCommentator(null),
  commentateBatch,
  batchSize = 70,
  summarize = createSummarizer(null),
  webDir = null,
}: Options) {
  const simulator = new Simulator(pool, {
    intervalMs,
    random,
    onBall: (ball) => {
      hub.broadcastBall(ball);
      // After the broadcast, and without waiting, so scoring never delays the feed.
      // Neither waits: the next ball never depends on the AI or on scoring.
      void scoreAndAnnounce(ball.matchId);
      void commentOn(ball);
      void summarizeEnded(ball);
    },
  });
  const server = createServer(createApp({
      pool,
      jwtSecret,
      simulator,
      moderator,
      ai,
      publish: (matchId, message) => hub.broadcast(matchId, message),
      webDir,
    }),
  );
  const hub = new Hub(server, pool, { heartbeatMs });

  async function commentOn(ball: Ball) {
    try {
      // A ball someone is watching gets its AI line at once. Every other ball gets the template
      // now, so the feed never waits, and its AI line later, in a batch: one AI call for a whole
      // innings instead of one per ball, so the free quotas cover every ball.
      const template = templateLine(ball);
      const commentary = hub.hasFans(ball.matchId) ? await commentate(ball) : template;
      await publishCommentary(ball, commentary);
      // The live commentator gives the template when its AI fails or its budget is spent.
      if (commentary === template) await waitForBatch(ball);
    } catch (error) {
      console.error("Commentary failed:", error);
    }
  }

  async function publishCommentary(ball: Ball, commentary: string) {
    await setCommentary(pool, ball.matchId, ball.seq, commentary);
    // "ballSeq", not "seq": only ball messages carry a seq, so clients can rely on it.
    hub.broadcast(ball.matchId, { type: "commentary", ballSeq: ball.seq, commentary });
  }

  // Balls that still have only the template, by match, waiting to be sent as one batch.
  const waiting = new Map<string, Ball[]>();

  async function waitForBatch(ball: Ball) {
    if (!commentateBatch) return;
    // The queue is updated before any batch is sent: sending takes an AI call, and a ball that
    // arrives meanwhile must not find the same balls still waiting.
    const ready: Ball[][] = [];
    let queue = waiting.get(ball.matchId) ?? [];
    // A new innings has begun: the last one is over, so its balls go now.
    if (queue.length && queue[0]!.innings !== ball.innings) {
      ready.push(queue);
      queue = [];
    }
    queue.push(ball);
    if (queue.length >= batchSize) {
      ready.push(queue);
      queue = [];
    }
    waiting.set(ball.matchId, queue);
    for (const balls of ready) await sendBatch(balls);
  }

  async function sendBatch(waitingBalls: Ball[]) {
    // Balls join the queue once their template is stored, and the database doesn't always finish
    // those writes in order, so the AI gets them sorted, as they were bowled.
    const balls = [...waitingBalls].sort((a, b) => a.seq - b.seq);
    const lines = await commentateBatch!(balls);
    for (const ball of balls) {
      const line = lines.get(ball.seq);
      if (line) await publishCommentary(ball, line);
    }
  }

  // The innings each match was last seen in. The first ball of a new innings means the last one
  // ended; after a restart, the first ball seen checks the innings before it too.
  const seenInnings = new Map<string, number>();

  async function summarizeEnded(ball: Ball) {
    if (seenInnings.get(ball.matchId) === ball.innings) return;
    seenInnings.set(ball.matchId, ball.innings);
    const ended = ball.innings - 1;
    if (ended < 1) return;
    try {
      if (await hasSummary(pool, ball.matchId, ended)) return;
      const match = await findMatch(pool, ball.matchId);
      if (!match) return;
      const facts = summaryFacts(match, await listInningsMatchBalls(pool, ball.matchId, ended), ended);
      const summary = await summarize(facts);
      // Stored once: a second server summing up the same innings changes nothing.
      if (await saveSummary(pool, ball.matchId, ended, summary)) {
        hub.broadcast(ball.matchId, { type: "summary", innings: ended, ...summary });
      }
    } catch (error) {
      console.error("Innings summary failed:", error);
    }
  }

  async function scoreAndAnnounce(matchId: string) {
    try {
      if (!(await scoreFinishedOvers(pool, matchId))) return;
      hub.broadcast(matchId, { type: "leaderboard", leaderboard: await leaderboard(pool, matchId) });
    } catch (error) {
      console.error("Scoring failed:", error);
    }
  }
  return { server, hub, simulator };
}
