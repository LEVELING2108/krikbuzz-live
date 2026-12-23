import { badge, type Ball } from "../match";

/** A round badge for a ball's outcome, with its meaning in words for screen readers. */
export function BallBadge({ ball, small = false }: { ball: Ball; small?: boolean }) {
  const { text, kind, spoken } = badge(ball);
  return (
    <span role="img" aria-label={spoken} className={`badge badge-${kind}${small ? " badge-small" : ""}`}>
      {text}
    </span>
  );
}
