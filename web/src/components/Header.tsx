import { Link, useLocation } from "react-router";
import { useAuth } from "../auth";
import { Logo } from "./Logo";

/** The bar at the top: the logo, and who is logged in or a Log in button. */
export function Header() {
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const here = encodeURIComponent(pathname + search);

  return (
    <header className="header">
      <Link to="/" className="header-home"><Logo /></Link>
      <div className="header-user">
        {user ? (
          <>
            <span className="header-name">{user.role === "admin" ? "Admin" : user.name}</span>
            <button type="button" className="link-button" onClick={logout}>Log out</button>
          </>
        ) : (
          <Link to={`/login?next=${here}`} className="button-outline">Log in</Link>
        )}
      </div>
    </header>
  );
}
