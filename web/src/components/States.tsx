import type { ReactNode } from "react";

/** Something went wrong: says what, and offers to try again. */
export function ErrorState({ message, onRetry, retryLabel = "Retry" }: {
  message: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-state">
      <p role="alert" className="error-state-message">{message}</p>
      <button type="button" className="button-secondary" onClick={onRetry}>{retryLabel}</button>
    </div>
  );
}

/** Nothing to show yet. */
export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>;
}
