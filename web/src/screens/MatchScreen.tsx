import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject, type UIEvent } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Ask } from "../components/Ask";
import { Chat } from "../components/Chat";
import { Feed } from "../components/Feed";
import { Header } from "../components/Header";
import { Leaderboard } from "../components/Leaderboard";
import { Predict } from "../components/Predict";
import { Scoreboard } from "../components/Scoreboard";
import { ErrorState } from "../components/States";
import { TabBar } from "../components/TabBar";
import { connectLive, type LiveState } from "../live";
import { announcement, feedItems, matchView, recentBalls, type Ball } from "../match";
import { useTitle } from "../title";
import type { ChatMessage, LeaderboardRow, Match, InningsSummary } from "../types";

// Live chat messages kept on top of the history the Chat tab loads.
const CHAT_KEPT = 200;
// Each section's name, by the last part of its address.
const SECTIONS: Record<string, string> = { predict: "Predict", leaderboard: "Leaderboard", chat: "Chat", ask: "Ask" };
// Sections with a box to type in. On a screen this short they fold the scoreboard, to leave room for it.
const TYPING = new Set(["Chat", "Ask"]);
const SHORT_SCREEN = "(max-height: 640px)";
// Past this much scrolling the scoreboard folds to one line.
const COMPACT_AFTER_PX = 40;
// The folded scoreboard's height: --scoreboard-compact-h in styles/tokens.css.
const COMPACT_BOARD_PX = 48;

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "missing" }
  /** since: the last seq of the first load. Balls after it came live, and slide in. */
  | { kind: "ready"; match: Match; balls: Ball[]; since: number };

/** One match: the scoreboard on top, a section below it, and the tabs along the bottom. */
export function MatchScreen() {
  const id = useParams().id ?? "";
  const { user } = useAuth();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [compact, setCompact] = useState(false);
  const [live, setLive] = useState<LiveState>("live");
  const [unseen, setUnseen] = useState(false);
  // Goes up each time an over is scored, so the Predict tab knows to fetch its points.
  const [scored, setScored] = useState(0);
  // The latest standings sent live, for the Leaderboard tab; null until the first one arrives.
  const [standings, setStandings] = useState<LeaderboardRow[] | null>(null);
  // Chat messages sent live since the screen opened, kept while another tab is open.
  const [chats, setChats] = useState<ChatMessage[]>([]);
  // AI summaries of finished innings, shown in the feed under each innings break and result.
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const body = useRef<HTMLElement>(null);
  const board = useRef<HTMLElement>(null);
  // Read by the live handlers, which must not reconnect each time the user scrolls.
  const scrolled = useRef(false);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const { matches } = await api<{ matches: Match[] }>("/api/matches");
      const match = matches.find((m) => m.id === id);
      if (!match) {
        setState({ kind: "missing" });
        return;
      }
      // The last two matches are enough to show the one being played and how the one before ended.
      const { balls } = await api<{ balls: Ball[] }>(`/api/matches/${encodeURIComponent(id)}/balls?since=${match.recentSince}`);
      setState({ kind: "ready", match, balls, since: balls.at(-1)?.seq ?? match.recentSince });
      // Extra to the feed, so it loads after it and a failure leaves the feed as it is.
      api<{ summaries: InningsSummary[] }>(`/api/matches/${encodeURIComponent(id)}/summaries`)
        .then(({ summaries }) => setSummaries(summaries), () => {});
    } catch {
      setState({ kind: "error" });
    }
  }, [id]);

  useEffect(() => void load(), [load]);

  /** Adds balls that aren't shown yet, in order, keeping only the current and previous match. */
  const add = useCallback((more: Ball[]) => {
    setState((now) => {
      if (now.kind !== "ready") return now;
      const seen = new Set(now.balls.map((ball) => ball.seq));
      const fresh = more.filter((ball) => !seen.has(ball.seq));
      return fresh.length ? { ...now, balls: recentBalls([...now.balls, ...fresh].sort((a, b) => a.seq - b.seq)) } : now;
    });
  }, []);

  /** Puts a commentary line on the ball it was written for. */
  const fillIn = useCallback((seq: number, commentary: string) => {
    setState((now) => now.kind !== "ready" ? now : {
      ...now,
      balls: now.balls.map((ball) => (ball.seq === seq ? { ...ball, commentary } : ball)),
    });
  }, []);

  // Once the first load is in, follow the match live from the last ball it had.
  const since = state.kind === "ready" ? state.since : null;
  useEffect(() => {
    if (since === null) return;
    return connectLive({
      matchId: id,
      since,
      onBall: (ball) => {
        add([ball]);
        if (scrolled.current) setUnseen(true);
      },
      onCommentary: fillIn,
      onState: setLive,
      onLeaderboard: (rows) => {
        setStandings(rows);
        setScored((count) => count + 1);
      },
      onChat: (message) => setChats((list) => [...list, message].slice(-CHAT_KEPT)),
      onSummary: (summary) => setSummaries((list) => [...list.filter((s) => s.innings !== summary.innings), summary]),
    });
  }, [id, since, add, fillIn]);

  const onScroll = (event: UIEvent<HTMLElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    const away = scrollTop > COMPACT_AFTER_PX;
    scrolled.current = away;
    if (!away) setUnseen(false);
    // Folding frees the difference between the full and folded scoreboard. If that much room makes
    // the section fit, the browser jumps back to the top, which unfolds it, and the section no
    // longer fits: the screen would flip back and forth for as long as the finger moves. So fold
    // only when there is still something to scroll afterwards.
    const freed = (board.current?.offsetHeight ?? 0) - COMPACT_BOARD_PX;
    const roomToFold = scrollHeight - clientHeight - freed > COMPACT_AFTER_PX;
    setCompact((folded) => away && (folded || roomToFold));
  };

  const toTop = () => {
    if (body.current) body.current.scrollTop = 0;
    scrolled.current = false;
    setCompact(false);
    setUnseen(false);
  };

  if (state.kind === "missing") return <NotFound />;

  return (
    <div className="match">
      <Header back action={user?.role === "admin" ? <BowlNext matchId={id} onBall={(ball) => add([ball])} /> : undefined} />
      {state.kind === "loading" && <Loading />}
      {state.kind === "error" && (
        <main className="match-body page"><ErrorState message="Couldn't load the feed." onRetry={() => void load()} /></main>
      )}
      {state.kind === "ready" && (
        <Ready match={state.match} balls={state.balls} since={state.since} live={live} compact={compact}
          body={body} board={board} onScroll={onScroll} unseen={unseen} onTop={toTop} scored={scored} standings={standings} chats={chats} summaries={summaries} />
      )}
      <TabBar matchId={id} />
    </div>
  );
}

function Ready({ match, balls, since, live, compact, body, board, onScroll, unseen, onTop, scored, standings, chats, summaries }: {
  match: Match;
  balls: Ball[];
  since: number;
  live: LiveState;
  compact: boolean;
  body: RefObject<HTMLElement | null>;
  board: RefObject<HTMLElement | null>;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  unseen: boolean;
  onTop: () => void;
  scored: number;
  standings: LeaderboardRow[] | null;
  chats: ChatMessage[];
  summaries: InningsSummary[];
}) {
  const view = useMemo(() => matchView(match, balls), [match, balls]);
  const items = useMemo(() => feedItems(match, balls, summaries), [match, balls, summaries]);
  const section = SECTIONS[useLocation().pathname.split("/")[3] ?? ""] ?? "Feed";
  const teams = `${match.teamA} v ${match.teamB}`;
  useTitle(section, teams);
  const short = useMediaQuery(SHORT_SCREEN);
  const online = useOnline();
  const lastBall = balls.at(-1);

  return (
    <>
      <Scoreboard ref={board} view={view} compact={compact || (short && TYPING.has(section))} live={live} />
      <main className="match-body" ref={body} onScroll={onScroll} aria-label={section}>
        <h1 className="visually-hidden">{teams}: {section}</h1>
        {!online && (
          <p className="offline-note" role="status">
            You're offline{lastBall ? ` · last ball at ${clockTime(lastBall.createdAt)}` : ""}
          </p>
        )}
        {unseen && (
          <div className="new-balls">
            <button type="button" className="button-new-balls" onClick={onTop}>New balls ↑</button>
          </div>
        )}
        <Routes>
          <Route index element={<><Announcer match={match} balls={balls} since={since} /><Feed items={items} freshAfter={since} /></>} />
          <Route path="predict" element={<Predict match={match} balls={balls} scored={scored} />} />
          <Route path="leaderboard" element={<Leaderboard matchId={match.id} live={standings} />} />
          <Route path="chat" element={<Chat matchId={match.id} live={chats} />} />
          <Route path="ask" element={<Ask matchId={match.id} />} />
          <Route path="*" element={<Navigate to={`/match/${match.id}`} replace />} />
        </Routes>
      </main>
    </>
  );
}

/** Whether a CSS media query matches now, following changes such as a phone turning on its side. */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function listenOnline(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

/** Whether the browser has a network, following it as it comes and goes. React reads it again once
 * it is listening, so a change just before that isn't missed. */
const useOnline = () => useSyncExternalStore(listenOnline, () => navigator.onLine);

/** A time as the fan's clock shows it, in 24 hours: "15:42". */
function clockTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function NotFound() {
  useTitle("Match not found");
  return (
    <div className="match">
      <Header back />
      <main className="page">
        <h1>Match not found</h1>
        <p className="muted">It may have been removed. <Link to="/">See all matches</Link></p>
      </main>
    </div>
  );
}

/**
 * Reads the key moments out to screen readers as they happen on the Feed: fours, sixes, wickets, the
 * end of each over, the innings break and the result. The region is there, empty, before the first
 * one, because screen readers ignore a live region that appears with its text already in it.
 */
function Announcer({ match, balls, since }: { match: Match; balls: Ball[]; since: number }) {
  const [text, setText] = useState("");
  const latest = balls.at(-1)?.seq ?? 0;
  useEffect(() => {
    // Only balls that arrived live: the ones loaded with the screen are already on it.
    if (latest <= since) return;
    const said = announcement(match, balls);
    if (said) setText(said);
    // Runs once per new ball: a commentary line changes the balls too, and must not repeat the last one.
  }, [latest]);
  return <p className="feed-announcer visually-hidden" aria-live="polite">{text}</p>;
}

/** An admin's button to bowl one ball now, without waiting for the next one. */
function BowlNext({ matchId, onBall }: { matchId: string; onBall: (ball: Ball) => void }) {
  const { call } = useAuth();
  const [busy, setBusy] = useState(false);

  const bowl = async () => {
    setBusy(true);
    try {
      const { ball } = await call<{ ball: Ball }>(`/api/matches/${encodeURIComponent(matchId)}/simulate`, { method: "POST" });
      onBall(ball);
    } catch {
      // The next ball arrives on its own; nothing is lost if this one fails.
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className="button-bowl" onClick={() => void bowl()} disabled={busy}>
      Bowl next ball
    </button>
  );
}

function Loading() {
  return (
    <>
      <div className="board board-skeleton" aria-hidden="true">
        <span className="shim" style={{ width: 90, height: 12 }} />
        <span className="shim" style={{ width: 120, height: 40 }} />
        <span className="shim" style={{ width: 200, height: 14 }} />
      </div>
      <main className="match-body">
        <span role="status" className="visually-hidden">Loading balls…</span>
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="feed-skeleton" aria-hidden="true">
            <span className="shim" style={{ width: 28, height: 14 }} />
            <span className="shim" style={{ width: 32, height: 32, borderRadius: 16 }} />
            <span className="shim" style={{ width: 180, height: 14 }} />
          </div>
        ))}
      </main>
    </>
  );
}
