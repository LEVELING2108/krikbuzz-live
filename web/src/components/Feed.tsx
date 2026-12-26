import { badge, overLabel, type Ball, type FeedItem } from "../match";
import { BallBadge } from "./BallBadge";

/** Ball by ball, newest first, with where overs, innings and matches end. */
export function Feed({ items, freshAfter = Infinity }: { items: FeedItem[]; freshAfter?: number }) {
  if (items.length === 0) return <p className="feed-waiting">Waiting for the first ball…</p>;

  return (
    <ul className="feed" aria-label="Ball by ball, newest first">
      {items.map((item) => {
        // Balls that arrive while watching slide in; the ones loaded with the page don't.
        const fresh = item.kind === "ball" && item.ball.seq > freshAfter;
        return <li key={item.key} className={`feed-${item.kind}${fresh ? ` feed-fresh${moment(item.ball)}` : ""}`}><Row item={item} /></li>;
      })}
    </ul>
  );
}

/** The classes that light up a four, a six or a wicket as it arrives, in its badge's colour. */
function moment(ball: Ball) {
  const { kind } = badge(ball);
  return kind === "four" || kind === "six" || kind === "wicket" ? ` feed-moment feed-moment-${kind}` : "";
}

function Row({ item }: { item: FeedItem }) {
  switch (item.kind) {
    case "ball": {
      const { ball } = item;
      return (
        <>
          <span className="feed-ball-over num">{overLabel(ball)}</span>
          <BallBadge ball={ball} />
          <div className="feed-text">
            <div className="feed-who">{ball.bowler} to {ball.batter}</div>
            {ball.commentary ? (
              <p className="feed-line">{ball.commentary}</p>
            ) : (
              <p className="feed-coming">Commentary coming… <span className="shim" aria-hidden="true" /></p>
            )}
          </div>
        </>
      );
    }
    case "over":
    case "innings":
      return <>{item.text}</>;
    case "break":
      return (
        <div className="feed-card">
          <h2>{item.title}</h2>
          <p>{item.text}</p>
        </div>
      );
    case "summary":
      return (
        <section className="feed-card feed-summary" aria-label={item.title}>
          <h2>{item.title}</h2>
          <p>{item.summary}</p>
          <ul>
            {item.highlights.map((highlight, i) => <li key={i}>{highlight}</li>)}
          </ul>
        </section>
      );
    case "result":
      return (
        <div className="feed-card">
          <h2>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--pitch)" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M9 20h6" />
            </svg>
            {item.text}
          </h2>
          <p className="num">{item.detail}</p>
        </div>
      );
  }
}
