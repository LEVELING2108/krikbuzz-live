/** The cricket ball mark and, unless compact, the app's name. */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="logo">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill="var(--pitch)" />
        <path d="M9 4.5c-1.6 4.6-1.6 10.4 0 15M15 4.5c1.6 4.6 1.6 10.4 0 15" stroke="#fff" strokeWidth="1.4"
          strokeDasharray="1.6 1.8" fill="none" />
      </svg>
      {compact ? <span className="visually-hidden">Krikbuzz Live</span> : <span className="logo-name">Krikbuzz Live</span>}
    </span>
  );
}
