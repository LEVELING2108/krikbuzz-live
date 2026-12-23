import type { MatchStatus } from "../types";

const LABELS: Record<MatchStatus, string> = { live: "Live", upcoming: "Upcoming", completed: "Completed" };

/** "● Live", "Upcoming" or "✓ Completed". The words carry the meaning; the colour only helps. */
export function StatusPill({ status }: { status: MatchStatus }) {
  return (
    <span className={`pill pill-${status}`}>
      {status === "live" && <span className="pill-dot" aria-hidden="true" />}
      {status === "upcoming" && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" strokeLinecap="round" />
        </svg>
      )}
      {status === "completed" && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {LABELS[status]}
    </span>
  );
}

export const statusWord = (status: MatchStatus) => LABELS[status].toLowerCase();
