import { Link, useLocation } from "react-router";

const ICONS = {
  Feed: <path d="M4 6h16M4 12h16M4 18h11" />,
  Predict: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></>,
  Leaderboard: <path d="M4 20v-6h5v6M9 20V9h6v11M15 20v-8h5v8M3 20h18" />,
  Chat: <path d="M4 5h16v11H9l-5 4z" />,
  Ask: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5V14M12 17h.01" /></>,
};

export const TABS = [
  { name: "Feed", path: "" },
  { name: "Predict", path: "predict" },
  { name: "Leaderboard", path: "leaderboard" },
  { name: "Chat", path: "chat" },
  { name: "Ask", path: "ask" },
] as const;

/** The match's sections, along the bottom where a thumb reaches them. */
export function TabBar({ matchId }: { matchId: string }) {
  const { pathname } = useLocation();
  const base = `/match/${matchId}`;
  const open = pathname.replace(/\/$/, "");

  return (
    <nav aria-label="Match sections" className="tabbar">
      {TABS.map((tab) => {
        const to = tab.path ? `${base}/${tab.path}` : base;
        const current = open === to;
        return (
          <Link key={tab.name} to={to} className="tab" aria-current={current ? "page" : undefined}>
            <span className="tab-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[tab.name]}</svg>
            </span>
            {tab.name}
          </Link>
        );
      })}
    </nav>
  );
}
