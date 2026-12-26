import { useEffect, useRef, type Ref } from "react";
import type { LiveState } from "../live";
import type { MatchView } from "../match";
import { reducedMotion } from "../motion";
import { BallBadge } from "./BallBadge";

/** The navy scoreboard. Once the feed scrolls it folds to one line, so the balls get the room. */
export function Scoreboard({ view, compact, live: state = "live", ref }: {
  view: MatchView;
  compact: boolean;
  live?: LiveState;
  ref?: Ref<HTMLElement>;
}) {
  const score = useScoreBump(view.score);
  const live = state === "reconnecting" ? (
    <span role="status" className="board-live board-reconnecting">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
        strokeLinecap="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></svg>
      Reconnecting…
    </span>
  ) : (
    <span role="status" className="board-live"><span className="board-live-dot" aria-hidden="true" />Live</span>
  );

  if (compact) {
    return (
      <section ref={ref} aria-label="Scoreboard" className="board board-compact">
        <span className="board-compact-score">
          {view.battingTeam} <span className="num">{view.score}</span> · <span className="num">{view.overs.split(" ")[0]}</span> ov
          · {view.runRate}
        </span>
        {live}
      </section>
    );
  }

  return (
    <section ref={ref} aria-label="Scoreboard" className="board">
      <div className="board-row">
        <span className="board-label">{view.label}</span>
        {live}
      </div>
      <div className="board-row board-main">
        <div>
          <div className="board-team">{view.battingTeam}</div>
          <div ref={score} className="board-score num">{view.score}</div>
        </div>
        <div className="board-side">
          <div className="board-overs num">{view.overs}</div>
          <div className="board-rate num">{view.runRate}</div>
        </div>
      </div>
      <div className="board-situation">{view.situation}</div>
      {view.batter && view.bowler && (
        <div className="board-players">Bat <strong>{view.batter}</strong> · Bowl <strong>{view.bowler}</strong></div>
      )}
      <div className="board-over">
        <span className="board-over-label">This over</span>
        {view.thisOver.length ? (
          <ul className="board-chips">
            {view.thisOver.map((ball) => <li key={ball.seq}><BallBadge ball={ball} small /></li>)}
          </ul>
        ) : (
          <span className="board-empty">No balls yet</span>
        )}
      </div>
    </section>
  );
}

/**
 * Bumps the score when it changes, but not when it first shows or when the scoreboard unfolds. Only
 * its scale changes, never its size on the page: a change in height is what once made folding loop.
 */
function useScoreBump(score: string) {
  const element = useRef<HTMLDivElement>(null);
  const shown = useRef(score);
  useEffect(() => {
    if (shown.current === score) return;
    shown.current = score;
    // Folded, the big score isn't there. Some older browsers have no animate().
    if (reducedMotion() || !element.current?.animate) return;
    element.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }],
      { duration: 320, easing: "ease-out" });
  }, [score]);
  return element;
}
