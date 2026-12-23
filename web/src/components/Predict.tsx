import { useCallback, useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { ApiError } from "../api";
import { useAuth } from "../auth";
import type { Ball } from "../match";
import {
  BUCKETS, bucketLabel, nextOver, pickNote, pickState, runsInOver, type Bucket, type Prediction,
} from "../predict";
import { battingTeam, type Match } from "../types";
import { ErrorState } from "./States";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const POINTS_RULE = "10 points if right · 3 if one bucket off";

/** The Predict tab: pick the runs for the next over, see it locked, then scored. */
export function Predict({ match, balls, scored }: { match: Match; balls: Ball[]; scored: number }) {
  const { user } = useAuth();
  const { pathname } = useLocation();

  if (!user) {
    return (
      <div className="predict">
        <section className="predict-card">
          <h2 className="predict-question">Predict the next over</h2>
          <p className="muted">Pick how many runs the next over will make. {POINTS_RULE}.</p>
          <Link to={`/login?next=${encodeURIComponent(pathname)}`} className="button-primary predict-login">
            Log in to predict
          </Link>
        </section>
      </div>
    );
  }
  if (user.role === "admin") {
    return <div className="predict"><p className="predict-note">Predictions are for fans. Admins run the match.</p></div>;
  }
  return <FanPredict match={match} balls={balls} scored={scored} />;
}

type Picks = { kind: "loading" } | { kind: "error" } | { kind: "ready"; picks: Prediction[] };

function FanPredict({ match, balls, scored }: { match: Match; balls: Ball[]; scored: number }) {
  const { call } = useAuth();
  const [picks, setPicks] = useState<Picks>({ kind: "loading" });
  const path = `/api/matches/${encodeURIComponent(match.id)}/predictions`;

  const load = useCallback(async (quietly: boolean) => {
    if (!quietly) setPicks({ kind: "loading" });
    try {
      const { predictions } = await call<{ predictions: Prediction[] }>(path);
      setPicks({ kind: "ready", picks: predictions });
    } catch {
      // A failed refresh keeps the picks already shown.
      if (!quietly) setPicks({ kind: "error" });
    }
  }, [call, path]);

  // Load once, then again each time an over is scored, quietly.
  useEffect(() => void load(scored > 0), [load, scored]);

  if (picks.kind === "loading") return <div className="predict"><span role="status">Loading your picks…</span></div>;
  if (picks.kind === "error") {
    return <div className="predict"><ErrorState message="Couldn't load your picks." onRetry={() => void load(false)} /></div>;
  }

  const all = picks.picks;
  const latestScored = all.find((p) => p.points !== null);
  const locked = all.find((p) => pickState(p, balls) === "locked");
  const keep = (prediction: Prediction) =>
    setPicks({ kind: "ready", picks: [prediction, ...all].sort((a, b) => b.innings - a.innings || b.over - a.over) });

  return (
    <div className="predict">
      {latestScored && <Result pick={latestScored} balls={balls} />}
      {locked && <Locked pick={locked} balls={balls} />}
      <NextOver path={path} balls={balls} picks={all} onSaved={keep} onStale={() => void load(true)} />
      <History match={match} balls={balls} picks={all} />
      <p className="predict-note">Totals update on the <Link to={`/match/${match.id}/leaderboard`}>Leaderboard</Link>.</p>
    </div>
  );
}

function Result({ pick, balls }: { pick: Prediction; balls: Ball[] }) {
  const runs = runsInOver(balls, pick.innings, pick.over);
  const points = pick.points ?? 0;
  const kind = points >= 10 ? "right" : points > 0 ? "near" : "miss";
  return (
    <section role="status" className={`predict-result predict-result-${kind}`}>
      <span className="predict-result-points num" aria-hidden="true">+{points}</span>
      <div>
        <h2>Over {pick.over}{runs === null ? "" : `: ${plural(runs, "run")}`} · you got {plural(points, "point")}</h2>
        <p>Your pick: {bucketLabel(pick.bucket)}. {pickNote(points)}</p>
      </div>
    </section>
  );
}

function Locked({ pick, balls }: { pick: Prediction; balls: Ball[] }) {
  const heading = useId();
  const last = balls.at(-1);
  const bowling = last?.innings === pick.innings && last.over === pick.over;
  return (
    <section className="predict-card" aria-labelledby={heading}>
      <div className="predict-card-top">
        <h2 id={heading} className="predict-question">Over {pick.over}</h2>
        <span className="predict-locked-pill">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
            strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
          Locked
        </span>
      </div>
      <div role="status" className="predict-progress">
        <span className="predict-progress-dot" aria-hidden="true" />
        {bowling ? `Over ${pick.over} in progress…` : `Over ${pick.over} bowled. Scoring…`}
      </div>
      <div className="predict-buckets" aria-label={`Buckets for over ${pick.over}, closed`}>
        {BUCKETS.map((bucket) => (
          <div key={bucket} className={`predict-bucket${bucket === pick.bucket ? " predict-bucket-mine" : ""}`}>
            <span>{bucketLabel(bucket)}</span>
            {bucket === pick.bucket && <span className="predict-bucket-tag">Your pick</span>}
          </div>
        ))}
      </div>
      <p className="predict-rule">{POINTS_RULE}</p>
    </section>
  );
}

function NextOver({ path, balls, picks, onSaved, onStale }: {
  path: string;
  balls: Ball[];
  picks: Prediction[];
  onSaved: (prediction: Prediction) => void;
  onStale: () => void;
}) {
  const { call } = useAuth();
  const heading = useId();
  const next = nextOver(balls);
  const mine = picks.find((p) => p.innings === next.innings && p.over === next.over);
  const [choice, setChoice] = useState<Bucket | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new over opens with a clean slate.
  const key = `${next.innings}-${next.over}`;
  useEffect(() => {
    setChoice(null);
    setError(null);
  }, [key]);

  const lockIn = async () => {
    if (!choice) {
      setError("Pick a bucket first.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { prediction } = await call<{ prediction: Prediction }>(path, {
        method: "POST", body: { innings: next.innings, over: next.over, bucket: choice },
      });
      onSaved(prediction);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409 && /already/i.test(failure.message)) {
        setError(`You've already picked over ${next.over}.`);
        onStale();
      } else if (failure instanceof ApiError && failure.status === 409) {
        setError(`Over ${next.over} has started, so it's locked. Pick the next one.`);
      } else {
        setError(failure instanceof Error ? failure.message : "Something went wrong. Try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="predict-card" aria-labelledby={heading}>
      <div>
        <div className="predict-kicker">Next over</div>
        <h2 id={heading} className="predict-question">How many runs in over {next.over}?</h2>
        <p className="predict-countdown">Locks in {plural(next.ballsToGo, "ball")}</p>
      </div>
      {mine ? (
        <div role="status" className="predict-saved">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--pitch)" strokeWidth="2.4"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <div>
            <div className="predict-saved-pick">Your pick for over {mine.over}: {bucketLabel(mine.bucket)}</div>
            <div className="predict-saved-note">Saved · locks when over {mine.over} starts</div>
          </div>
        </div>
      ) : (
        <>
          <fieldset className="predict-choices">
            <legend className="visually-hidden">Runs in over {next.over}</legend>
            {BUCKETS.map((bucket) => (
              <label key={bucket} className={`predict-option${choice === bucket ? " predict-option-chosen" : ""}`}>
                <input type="radio" name="bucket" value={bucket} checked={choice === bucket}
                  onChange={() => { setChoice(bucket); setError(null); }} />
                <span>{bucketLabel(bucket)}</span>
              </label>
            ))}
          </fieldset>
          {error && <p role="alert" className="predict-error">{error}</p>}
          {saving && <p role="status" className="predict-saving">Saving…</p>}
          <button type="button" className="button-primary" onClick={() => void lockIn()} disabled={saving}>Lock in</button>
        </>
      )}
      {mine && error && <p role="alert" className="predict-error">{error}</p>}
      <p className="predict-rule">{POINTS_RULE}</p>
    </section>
  );
}

function History({ match, balls, picks }: { match: Match; balls: Ball[]; picks: Prediction[] }) {
  if (picks.length === 0) return <p className="predict-note">No picks yet. Your picks and points show here.</p>;
  return (
    <section className="predict-history">
      <h2 className="predict-kicker">Your picks</h2>
      <ul aria-label="Your picks">
        {picks.map((p) => {
          const state = pickState(p, balls);
          return (
            <li key={`${p.innings}-${p.over}`}>
              <span className="predict-history-over">Over {p.over} · {battingTeam(match, p.innings)} batting</span>
              <span className="predict-history-pick num">{bucketLabel(p.bucket)}</span>
              <span className={`predict-history-state predict-history-${state.replace(" ", "-")}`}>
                {state === "scored" ? `+${p.points}` : state === "locked" ? "Locked" : state === "open" ? `Waiting for over ${p.over}` : "Not bowled"}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
