import type { MatchView } from "../match";
import { BallBadge } from "./BallBadge";

/** The navy scoreboard. Once the feed scrolls it folds to one line, so the balls get the room. */
export function Scoreboard({ view, compact }: { view: MatchView; compact: boolean }) {
  const live = <span role="status" className="board-live"><span className="board-live-dot" aria-hidden="true" />Live</span>;

  if (compact) {
    return (
      <section aria-label="Scoreboard" className="board board-compact">
        <span className="board-compact-score">
          {view.battingTeam} <span className="num">{view.score}</span> · <span className="num">{view.overs.split(" ")[0]}</span> ov
          · {view.runRate}
        </span>
        {live}
      </section>
    );
  }

  return (
    <section aria-label="Scoreboard" className="board">
      <div className="board-row">
        <span className="board-label">{view.label}</span>
        {live}
      </div>
      <div className="board-row board-main">
        <div>
          <div className="board-team">{view.battingTeam}</div>
          <div className="board-score num">{view.score}</div>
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
