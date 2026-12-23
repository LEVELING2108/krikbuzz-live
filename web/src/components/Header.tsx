import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { useAuth } from "../auth";
import { Logo } from "./Logo";

/**
 * The bar at the top: the logo, and who is logged in or a Log in button. Inside a match it also
 * has a way back to the list, and an admin's action; the name gives way to make room for it.
 */
export function Header({ back = false, action }: { back?: boolean; action?: ReactNode }) {
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const here = encodeURIComponent(pathname + search);

  return (
    <header className="header">
      <div className="header-start">
        {back && (
          <Link to="/" className="header-back" aria-label="Back to matches">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          </Link>
        )}
        <Link to="/" className="header-home"><Logo compact={Boolean(action)} /></Link>
      </div>
      <div className="header-user">
        {action}
        {user ? (
          <>
            {!action && <span className="header-name">{user.role === "admin" ? "Admin" : user.name}</span>}
            <button type="button" className="link-button" onClick={logout}>Log out</button>
          </>
        ) : (
          <Link to={`/login?next=${here}`} className="button-outline">Log in</Link>
        )}
      </div>
    </header>
  );
}
