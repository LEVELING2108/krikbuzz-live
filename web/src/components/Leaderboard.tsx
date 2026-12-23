import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import type { LeaderboardRow } from "../types";
import { ErrorState } from "./States";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; rows: LeaderboardRow[] };

const reducedMotion = () => typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The match's top 100 fans. Loads once, then takes each new table the server sends live when
 * an over is scored.
 */
export function Leaderboard({ matchId, live }: { matchId: string; live: LeaderboardRow[] | null }) {
  const { user } = useAuth();
  const [state, setState] = useState<State>({ kind: "loading" });
  // Fans whose points went up with the latest table, so their rows can flash.
  const [gained, setGained] = useState<Set<number>>(new Set());
  const before = useRef<Map<number, number>>(new Map());

  const show = useCallback((rows: LeaderboardRow[], fresh: boolean) => {
    if (fresh) {
      setGained(new Set(rows.filter((r) => r.points > (before.current.get(r.userId) ?? 0)).map((r) => r.userId)));
    }
    before.current = new Map(rows.map((r) => [r.userId, r.points]));
    setState({ kind: "ready", rows });
  }, []);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const { leaderboard } = await api<{ leaderboard: LeaderboardRow[] }>(
        `/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
      show(leaderboard, false);
    } catch {
      setState({ kind: "error" });
    }
  }, [matchId, show]);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (live) show(live, true);
  }, [live, show]);

  if (state.kind === "loading") return <Skeleton />;
  if (state.kind === "error") {
    return <div className="lb-message"><ErrorState message="Couldn't load the leaderboard." onRetry={() => void load()} /></div>;
  }

  const { rows } = state;
  const shared = (rank: number) => rows.filter((r) => r.rank === rank).length > 1;
  const onBoard = user && rows.some((r) => r.userId === user.id);

  return (
    <div className="lb">
      <div className="lb-head" aria-hidden="true"><span>Rank · Fan</span><span className="lb-head-right"><span>Correct</span><span>Points</span></span></div>
      {rows.length === 0 ? (
        <p className="lb-message">No picks yet. Be the first on <Link to={`/match/${matchId}/predict`}>Predict</Link>.</p>
      ) : (
        <ol className="lb-rows" aria-label="Top 100 fans">
          {rows.map((r) => {
            const mine = user?.id === r.userId;
            const flash = gained.has(r.userId);
            return (
              // A new key for a row that gained points replays its flash.
              <li key={flash ? `${r.userId}-${r.points}` : r.userId}
                className={`lb-row${mine ? " lb-mine" : ""}${flash ? " lb-gained" : ""}`}>
                <span className="lb-rank num">#{r.rank}</span>
                <span className="lb-name">{r.name}</span>
                {mine && <span className="lb-you">You</span>}
                {shared(r.rank) && <span className="lb-tied">tied</span>}
                <span className="lb-correct num">{r.correct}<span className="visually-hidden"> correct</span></span>
                <span className="lb-points num">{mine ? <CountUp to={r.points} /> : r.points} pts</span>
              </li>
            );
          })}
        </ol>
      )}
      {user && user.role === "fan" && !onBoard && rows.length > 0 && (
        <p className="lb-message">Not on the board yet? <Link to={`/match/${matchId}/predict`}>Picks on Predict</Link> earn points.</p>
      )}
      {!user && (
        <p className="lb-message">
          <Link to={`/login?next=${encodeURIComponent(`/match/${matchId}/predict`)}`}>Log in to predict</Link> and join the board.
        </p>
      )}
    </div>
  );
}

/** Counts up to a new total, so a fan sees their points arrive. Jumps straight there with reduced motion. */
function CountUp({ to }: { to: number }) {
  const [shown, setShown] = useState(to);
  const from = useRef(to);

  useEffect(() => {
    const start = from.current;
    from.current = to;
    if (start === to || reducedMotion()) {
      setShown(to);
      return;
    }
    const began = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / 700);
      setShown(Math.round(start + (to - start) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to]);

  return <>{shown}</>;
}

function Skeleton() {
  return (
    <div className="lb">
      <span role="status" className="visually-hidden">Loading leaderboard</span>
      {["120px", "90px", "110px", "100px", "80px", "96px"].map((width) => (
        <div key={width} className="lb-row" aria-hidden="true">
          <span className="shim" style={{ width: 28, height: 14 }} />
          <span className="shim" style={{ width, height: 14 }} />
          <span style={{ flex: 1 }} />
          <span className="shim" style={{ width: 52, height: 14 }} />
        </div>
      ))}
    </div>
  );
}
