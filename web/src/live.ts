import type { Ball } from "./match";
import type { ChatMessage, InningsSummary, LeaderboardRow } from "./types";

/** live: connected. reconnecting: dropped and trying again. gone: the server refused the request. */
export type LiveState = "live" | "reconnecting" | "gone";

interface Options {
  matchId: string;
  /** The last seq already shown: the server sends every ball after it, in order, then live ones. */
  since: number;
  onBall: (ball: Ball) => void;
  onCommentary: (ballSeq: number, commentary: string) => void;
  onState: (state: LiveState) => void;
  /** An over has been scored: the server sends the new standings. */
  onLeaderboard?: (rows: LeaderboardRow[]) => void;
  onChat?: (message: ChatMessage) => void;
  /** An innings has ended and been summed up. */
  onSummary?: (summary: InningsSummary) => void;
}

const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 15_000;
// The server closes with this when the request itself is wrong (unknown match, bad since):
// asking again would get the same answer.
const REFUSED = 1008;

/**
 * Follows a match's balls over the WebSocket. After a drop it reconnects on its own from the last
 * ball seen, so missed balls arrive in order and none arrives twice. Returns a function that stops it.
 */
export function connectLive({ matchId, since, onBall, onCommentary, onState, onLeaderboard, onChat, onSummary }: Options): () => void {
  let lastSeq = since;
  let failures = 0;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let state: LiveState | null = null;

  const setState = (next: LiveState) => {
    if (next !== state) onState((state = next));
  };

  const open = () => {
    if (retry) clearTimeout(retry);
    retry = null;
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({ matchId, since: String(lastSeq) });
    const ws = new WebSocket(`${scheme}//${location.host}/ws?${params}`);
    socket = ws;

    ws.onopen = () => {
      failures = 0;
      setState("live");
    };
    ws.onmessage = (event: MessageEvent<string>) => {
      let message: {
        type?: string; seq?: number; ballSeq?: number; commentary?: string; leaderboard?: LeaderboardRow[]; message?: ChatMessage;
        innings?: number; summary?: string; highlights?: string[];
      };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (message.type === "ball" && typeof message.seq === "number" && message.seq > lastSeq) {
        lastSeq = message.seq;
        onBall(message as unknown as Ball);
      } else if (message.type === "commentary" && typeof message.ballSeq === "number" && message.commentary) {
        onCommentary(message.ballSeq, message.commentary);
      } else if (message.type === "leaderboard" && Array.isArray(message.leaderboard)) {
        onLeaderboard?.(message.leaderboard);
      } else if (message.type === "chat" && message.message) {
        onChat?.(message.message);
      } else if (
        message.type === "summary" && typeof message.innings === "number" && message.summary && Array.isArray(message.highlights)
      ) {
        onSummary?.({ innings: message.innings, summary: message.summary, highlights: message.highlights });
      }
    };
    ws.onclose = (event: CloseEvent) => {
      if (stopped || ws !== socket) return;
      socket = null;
      if (event.code === REFUSED) {
        setState("gone");
        return;
      }
      setState("reconnecting");
      const wait = Math.min(FIRST_WAIT_MS * 2 ** failures, LONGEST_WAIT_MS);
      failures += 1;
      retry = setTimeout(open, wait);
    };
  };

  // Back online, or back on the tab: no point waiting out the rest of the delay.
  const now = () => {
    if (!stopped && retry) open();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") now();
  };

  window.addEventListener("online", now);
  document.addEventListener("visibilitychange", onVisible);
  open();

  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    window.removeEventListener("online", now);
    document.removeEventListener("visibilitychange", onVisible);
    socket?.close();
  };
}
