import type { IncomingMessage, Server } from "node:http";
import type { Pool } from "pg";
import { WebSocket, WebSocketServer } from "ws";
import { latestSeq, listBallsSince, parseSince, SINCE_ERROR, type Ball } from "../matches/balls.js";
import { findMatch } from "../matches/matches.js";

const REPLAY_PAGE = 500;
// About 4,000 balls. A fan this far behind is dropped, and catches up by reconnecting.
const MAX_BUFFERED_BYTES = 1_000_000;

const GOING_AWAY = 1001;
const BAD_REQUEST = 1008;
const SERVER_ERROR = 1011;

export interface HubOptions {
  heartbeatMs?: number;
  /** Names this instance in an X-Instance header on each WebSocket connection. */
  instance?: string | null;
  /** Called each time a fan has opened a match and is live. Must not throw. */
  onJoin?: (matchId: string) => void;
}

interface Fan {
  socket: WebSocket;
  matchId: string;
  lastSeq: number;
  /** Live balls held back until the replay is done; null once the fan is live. */
  waiting: Ball[] | null;
  /** Whether the fan has answered the latest ping. */
  alive: boolean;
}

/** Sends every ball to every fan of its match, at /ws?matchId=<id>&since=<seq>. */
export class Hub {
  private readonly wss: WebSocketServer;
  private readonly fans = new Set<Fan>();
  private readonly heartbeat: NodeJS.Timeout;
  private readonly onJoin: (matchId: string) => void;

  constructor(
    server: Server,
    private readonly pool: Pool,
    { heartbeatMs = 30_000, instance = null, onJoin = () => {} }: HubOptions = {},
  ) {
    this.onJoin = onJoin;
    // Fans only listen, so there is no reason to accept a large message.
    this.wss = new WebSocketServer({ server, path: "/ws", maxPayload: 1024 });
    this.wss.on("connection", (socket, request) => void this.join(socket, request));
    if (instance) this.wss.on("headers", (headers) => headers.push(`X-Instance: ${instance}`));
    this.heartbeat = setInterval(() => this.dropDeadFans(), heartbeatMs);
  }

  broadcastBall(ball: Ball): void {
    const message = encode(ball); // Encoded once, however many fans there are.
    for (const fan of this.fans) {
      if (fan.matchId !== ball.matchId) continue;
      if (fan.waiting) fan.waiting.push(ball);
      else this.send(fan, ball, message);
    }
  }

  /** Sends a message, such as a leaderboard update, to every fan of a match. */
  broadcast(matchId: string, message: { type: string; [field: string]: unknown }): void {
    const data = JSON.stringify({ ...message, matchId });
    for (const fan of this.fans) {
      if (fan.matchId === matchId && fan.socket.readyState === WebSocket.OPEN) fan.socket.send(data);
    }
  }

  /** Whether anyone has this match open right now. */
  hasFans(matchId: string): boolean {
    for (const fan of this.fans) if (fan.matchId === matchId) return true;
    return false;
  }

  /** The matches someone has open right now. */
  watchedMatches(): Set<string> {
    return new Set([...this.fans].map((fan) => fan.matchId));
  }

  /** Disconnects every fan, so they reconnect to a server that is staying up. */
  async close(): Promise<void> {
    clearInterval(this.heartbeat);
    for (const socket of this.wss.clients) socket.close(GOING_AWAY, "Server restarting");
    const giveUp = setTimeout(() => {
      for (const socket of this.wss.clients) socket.terminate();
    }, 1000);
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    clearTimeout(giveUp);
  }

  private async join(socket: WebSocket, request: IncomingMessage): Promise<void> {
    const params = new URL(request.url ?? "", "http://localhost").searchParams;
    const matchId = params.get("matchId") ?? "";
    const fan: Fan = { socket, matchId, lastSeq: 0, waiting: [], alive: true };

    // Join before reading the database, so a ball bowled during the read is held, not lost.
    this.fans.add(fan);
    socket.on("close", () => this.fans.delete(fan));
    socket.on("pong", () => (fan.alive = true));
    // The close event always follows an error, and does the cleaning up.
    socket.on("error", () => {});

    try {
      if (!(await findMatch(this.pool, matchId))) {
        socket.close(BAD_REQUEST, "Match not found");
        return;
      }
      if (params.has("since")) {
        const since = parseSince(params.get("since"));
        if (since === null) {
          socket.close(BAD_REQUEST, SINCE_ERROR);
          return;
        }
        await this.replay(fan, since);
      }
      for (const ball of fan.waiting ?? []) this.send(fan, ball);
      fan.waiting = null;
      this.onJoin(matchId);
    } catch (error) {
      console.error("Replay failed:", error);
      socket.close(SERVER_ERROR, "Please reconnect");
    }
  }

  private async replay(fan: Fan, since: number): Promise<void> {
    // A since ahead of the match has nothing to replay, and must not block live balls.
    if (since > (await latestSeq(this.pool, fan.matchId))) return;
    fan.lastSeq = since;

    let page: Ball[];
    do {
      page = await listBallsSince(this.pool, fan.matchId, fan.lastSeq, REPLAY_PAGE);
      for (const ball of page) this.send(fan, ball);
      await flushed(fan.socket); // A slow fan slows its own replay, not the server's memory.
    } while (page.length === REPLAY_PAGE && fan.socket.readyState === WebSocket.OPEN);
  }

  /** Skips a ball the fan already has, such as one both replayed and held. */
  private send(fan: Fan, ball: Ball, message = encode(ball)): void {
    if (ball.seq <= fan.lastSeq || fan.socket.readyState !== WebSocket.OPEN) return;
    if (fan.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      fan.socket.terminate();
      return;
    }
    fan.lastSeq = ball.seq;
    fan.socket.send(message);
  }

  private dropDeadFans(): void {
    for (const fan of this.fans) {
      if (!fan.alive) {
        fan.socket.terminate();
        continue;
      }
      fan.alive = false;
      if (fan.socket.readyState === WebSocket.OPEN) fan.socket.ping();
    }
  }
}

const encode = (ball: Ball) => JSON.stringify({ type: "ball", ...ball });

/** Resolves once everything sent so far has left this process, or the socket has closed. */
function flushed(socket: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    if (socket.readyState !== WebSocket.OPEN) resolve();
    else socket.ping(undefined, undefined, () => resolve());
  });
}
