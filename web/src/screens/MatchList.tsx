import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { Header } from "../components/Header";
import { InstallApp } from "../components/InstallApp";
import { EmptyState, ErrorState } from "../components/States";
import { StatusPill, statusWord } from "../components/StatusPill";
import { pushSupported, WicketAlerts } from "../components/WicketAlerts";
import { useTitle } from "../title";
import { battingTeam, type Match } from "../types";

// The score on a card is refreshed this often while the page is in view. A live connection would
// count as a viewer and start AI commentary for people who are only looking at the list.
const REFRESH_MS = 15_000;

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; matches: Match[] };

export function MatchList() {
  useTitle("Matches");
  const [state, setState] = useState<State>({ kind: "loading" });
  // The server's key for wicket alerts; null while unknown, or when alerts aren't set up.
  const [alertKey, setAlertKey] = useState<string | null>(null);
  const ready = state.kind === "ready";

  const load = useCallback(async (quietly = false) => {
    if (!quietly) setState({ kind: "loading" });
    try {
      const { matches } = await api<{ matches: Match[] }>("/api/matches");
      setState({ kind: "ready", matches });
    } catch {
      // A failed refresh keeps the cards already shown.
      if (!quietly) setState({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Asked once the matches show, and only by a browser that can get alerts at all.
  useEffect(() => {
    if (!ready || !pushSupported()) return;
    let current = true;
    api<{ publicKey: string }>("/api/push/key").then(({ publicKey }) => current && setAlertKey(publicKey), () => {});
    return () => {
      current = false;
    };
  }, [ready]);

  return (
    <>
      <Header />
      <main className="page match-list">
        <h1>Matches</h1>
        {state.kind === "loading" && <CardSkeleton />}
        {state.kind === "error" && <ErrorState message="Couldn't load matches." onRetry={() => void load()} />}
        {state.kind === "ready" && state.matches.length === 0 && (
          <EmptyState><p>No matches yet</p></EmptyState>
        )}
        {state.kind === "ready" && state.matches.length > 0 && (
          <>
            <ul className="cards">
              {state.matches.map((match) => (
                <li key={match.id}>
                  <MatchCard match={match} />
                  {alertKey && <WicketAlerts match={match} serverKey={alertKey} />}
                </li>
              ))}
            </ul>
            <p className="muted small">Tap a match to follow it ball by ball.</p>
            <InstallApp />
          </>
        )}
      </main>
    </>
  );
}

function MatchCard({ match }: { match: Match }) {
  const { score } = match;
  const batting = battingTeam(match, score.innings);
  const runRate = score.runRate.toFixed(2);
  const spoken =
    `${match.teamA} v ${match.teamB}, ${statusWord(match.status)}. ` +
    `${batting} ${score.runs} for ${score.wickets}, ${score.overs} overs, run rate ${runRate}. Open match`;

  return (
    <Link to={`/match/${match.id}`} className="card match-card" aria-label={spoken}>
      <div className="match-card-body">
        <div className="match-card-top">
          <span className="match-card-teams">{match.teamA} v {match.teamB}</span>
          <StatusPill status={match.status} />
        </div>
        <div className="match-card-score">
          <span className="num">{batting} {score.runs}/{score.wickets}</span>{" "}
          <span className="match-card-rate">(<span className="num">{score.overs}</span> ov) · RR <span className="num">{runRate}</span></span>
        </div>
      </div>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2.2"
        strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
    </Link>
  );
}

function CardSkeleton() {
  return (
    <>
      <span role="status" className="visually-hidden">Loading matches</span>
      <div className="card skeleton-card" aria-hidden="true">
        <div className="skeleton-row"><span className="shim" style={{ width: 150, height: 18 }} />
          <span className="shim" style={{ width: 56, height: 24, borderRadius: 12 }} /></div>
        <span className="shim" style={{ width: 210, height: 14 }} />
      </div>
    </>
  );
}
