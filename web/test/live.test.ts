import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connectLive, type LiveState } from "../src/live";
import { ball } from "./balls";
import { FakeSocket, fakeSockets } from "./fake-socket";

beforeEach(() => {
  vi.useFakeTimers();
  fakeSockets();
});
afterEach(() => vi.useRealTimers());

function connect(since = 10) {
  const balls: number[] = [];
  const lines: [number, string][] = [];
  const states: LiveState[] = [];
  const boards: unknown[] = [];
  const chats: unknown[] = [];
  const summaries: unknown[] = [];
  const stop = connectLive({
    matchId: "demo",
    since,
    onBall: (b) => balls.push(b.seq),
    onCommentary: (seq, line) => lines.push([seq, line]),
    onState: (state) => states.push(state),
    onLeaderboard: (rows) => boards.push(rows),
    onChat: (message) => chats.push(message),
    onSummary: (summary) => summaries.push(summary),
  });
  return { balls, lines, states, stop, boards, chats, summaries };
}

const withSeq = (seq: number) => ({ type: "ball", ...ball(1, 1, 1, 0), seq });

test("it asks for the balls after the last one shown", () => {
  connect(42);
  const url = new URL(FakeSocket.last.url);
  expect(url.pathname).toBe("/ws");
  expect(url.protocol).toBe("ws:"); // The test page is on http; on https it is wss.
  expect(url.searchParams.get("matchId")).toBe("demo");
  expect(url.searchParams.get("since")).toBe("42");
});

test("balls already seen are skipped, so none shows twice", () => {
  const live = connect(10);
  FakeSocket.last.open();
  for (const seq of [9, 10, 11, 12, 11]) FakeSocket.last.receive(withSeq(seq));
  expect(live.balls).toEqual([11, 12]);
});

test("a commentary line reaches the ball it is for; other messages are left alone", () => {
  const live = connect();
  FakeSocket.last.open();
  FakeSocket.last.receive({ type: "commentary", matchId: "demo", ballSeq: 11, commentary: "Driven for four." });
  FakeSocket.last.receive({ type: "chat", matchId: "demo", message: { text: "hi" } });
  expect(live.lines).toEqual([[11, "Driven for four."]]);
  expect(live.balls).toEqual([]);
});

test("after a drop it reconnects from the last ball seen, waiting longer each time", () => {
  const live = connect(10);
  FakeSocket.last.open();
  FakeSocket.last.receive(withSeq(11));
  expect(live.states).toEqual(["live"]);

  FakeSocket.last.drop();
  expect(live.states.at(-1)).toBe("reconnecting");
  vi.advanceTimersByTime(999);
  expect(FakeSocket.opened).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(FakeSocket.opened).toHaveLength(2);
  expect(new URL(FakeSocket.last.url).searchParams.get("since")).toBe("11");

  // It failed again before opening: the wait doubles.
  FakeSocket.last.drop();
  vi.advanceTimersByTime(1999);
  expect(FakeSocket.opened).toHaveLength(2);
  vi.advanceTimersByTime(1);
  expect(FakeSocket.opened).toHaveLength(3);

  // Once it is back, the missed balls arrive and it is live again.
  FakeSocket.last.open();
  FakeSocket.last.receive(withSeq(12));
  expect(live.balls).toEqual([11, 12]);
  expect(live.states.at(-1)).toBe("live");

  // A later drop starts from a short wait again.
  FakeSocket.last.drop();
  vi.advanceTimersByTime(1000);
  expect(FakeSocket.opened).toHaveLength(4);
});

test("the wait never grows past 15 seconds", () => {
  connect();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    FakeSocket.last.drop();
    vi.advanceTimersByTime(15_000);
  }
  expect(FakeSocket.opened).toHaveLength(9);
});

test("a refused request is not retried", () => {
  const live = connect();
  FakeSocket.last.drop(1008, "Match not found");
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.opened).toHaveLength(1);
  expect(live.states.at(-1)).toBe("gone");
});

test("coming back online reconnects at once", () => {
  connect();
  FakeSocket.last.drop();
  window.dispatchEvent(new Event("online"));
  expect(FakeSocket.opened).toHaveLength(2);
  // The waiting retry was cancelled, so it doesn't open a third.
  vi.advanceTimersByTime(20_000);
  expect(FakeSocket.opened).toHaveLength(2);
});

test("stopping closes the socket and nothing reconnects", () => {
  const live = connect();
  FakeSocket.last.open();
  live.stop();
  expect(FakeSocket.last.closed).toBe(true);
  FakeSocket.last.drop();
  window.dispatchEvent(new Event("online"));
  vi.advanceTimersByTime(60_000);
  expect(FakeSocket.opened).toHaveLength(1);
});

test("a leaderboard message passes on the new standings", () => {
  const live = connect();
  FakeSocket.last.open();
  const rows = [{ rank: 1, userId: 7, name: "Priya Sharma", points: 10, correct: 1 }];
  FakeSocket.last.receive({ type: "leaderboard", matchId: "demo", leaderboard: rows });
  FakeSocket.last.receive({ type: "leaderboard", matchId: "demo" }); // No rows: ignored.
  expect(live.boards).toEqual([rows]);
});

test("a chat message is passed on", () => {
  const live = connect();
  FakeSocket.last.open();
  const message = { id: 3, userId: 7, name: "Priya Sharma", text: "What a six", createdAt: "2026-12-24T10:00:00.000Z" };
  FakeSocket.last.receive({ type: "chat", matchId: "demo", message });
  FakeSocket.last.receive({ type: "chat", matchId: "demo" }); // No message: ignored.
  expect(live.chats).toEqual([message]);
});

test("an innings summary is passed on", () => {
  const live = connect();
  FakeSocket.last.open();
  const summary = { innings: 3, summary: "India made 150/6.", highlights: ["One.", "Two.", "Three."] };
  FakeSocket.last.receive({ type: "summary", matchId: "demo", ...summary });
  FakeSocket.last.receive({ type: "summary", matchId: "demo", innings: 4 }); // No text: ignored.
  expect(live.summaries).toEqual([summary]);
});
