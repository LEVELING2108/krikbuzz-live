import { useCallback, useEffect, useMemo, useState, type UIEvent } from "react";
import { Link, Route, Routes, useParams } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import { Feed } from "../components/Feed";
import { Header } from "../components/Header";
import { Scoreboard } from "../components/Scoreboard";
import { EmptyState, ErrorState } from "../components/States";
import { TabBar } from "../components/TabBar";
import { feedItems, matchView, type Ball } from "../match";
import type { Match } from "../types";

// Past this much scrolling the scoreboard folds to one line.
const COMPACT_AFTER_PX = 40;

type State =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "missing" }
  | { kind: "ready"; match: Match; balls: Ball[] };

/** One match: the scoreboard on top, a section below it, and the tabs along the bottom. */
export function MatchScreen() {
  const id = useParams().id ?? "";
  const { user } = useAuth();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [compact, setCompact] = useState(false);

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
      setState({ kind: "ready", match, balls });
    } catch {
      setState({ kind: "error" });
    }
  }, [id]);

  useEffect(() => void load(), [load]);

  /** Adds balls that aren't shown yet, in order. */
  const add = useCallback((more: Ball[]) => {
    setState((now) => {
      if (now.kind !== "ready") return now;
      const seen = new Set(now.balls.map((ball) => ball.seq));
      const fresh = more.filter((ball) => !seen.has(ball.seq));
      return fresh.length ? { ...now, balls: [...now.balls, ...fresh].sort((a, b) => a.seq - b.seq) } : now;
    });
  }, []);

  const onScroll = (event: UIEvent<HTMLElement>) => setCompact(event.currentTarget.scrollTop > COMPACT_AFTER_PX);

  if (state.kind === "missing") {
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

  return (
    <div className="match">
      <Header back action={user?.role === "admin" ? <BowlNext matchId={id} onBall={(ball) => add([ball])} /> : undefined} />
      {state.kind === "loading" && <Loading />}
      {state.kind === "error" && (
        <main className="match-body page"><ErrorState message="Couldn't load the feed." onRetry={() => void load()} /></main>
      )}
      {state.kind === "ready" && <Ready match={state.match} balls={state.balls} compact={compact} onScroll={onScroll} />}
      <TabBar matchId={id} />
    </div>
  );
}

function Ready({ match, balls, compact, onScroll }: {
  match: Match;
  balls: Ball[];
  compact: boolean;
  onScroll: (event: UIEvent<HTMLElement>) => void;
}) {
  const view = useMemo(() => matchView(match, balls), [match, balls]);
  const items = useMemo(() => feedItems(match, balls), [match, balls]);

  return (
    <>
      <Scoreboard view={view} compact={compact} />
      <main className="match-body" onScroll={onScroll}>
        <Routes>
          <Route index element={<Feed items={items} />} />
          <Route path="*" element={<EmptyState><p>Coming soon</p></EmptyState>} />
        </Routes>
      </main>
    </>
  );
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
