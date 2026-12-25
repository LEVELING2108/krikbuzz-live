import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";

export interface User {
  id: number;
  email: string;
  name: string;
  role: "fan" | "admin";
}

interface Session {
  token: string;
  user: User;
}

interface Auth {
  user: User | null;
  token: string | null;
  signup: (details: { name: string; email: string; password: string }) => Promise<void>;
  login: (details: { email: string; password: string }) => Promise<void>;
  logout: () => void;
  /** Calls the API as the logged-in user. A 401 means the login has expired, so it logs out. */
  call: <T>(path: string, options?: { method?: "GET" | "POST" | "DELETE"; body?: unknown }) => Promise<T>;
}

const STORAGE_KEY = "krikbuzz-auth";

function saved(): Session | null {
  try {
    const session = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    return session?.token && session?.user ? session : null;
  } catch {
    return null;
  }
}

const AuthContext = createContext<Auth | null>(null);

/** Keeps the login across visits until the fan logs out or the token stops working. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(saved);

  const keep = useCallback((next: Session | null) => {
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
    setSession(next);
  }, []);

  const value = useMemo<Auth>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      signup: async (details) => keep(await api<Session>("/api/auth/signup", { method: "POST", body: details })),
      login: async (details) => keep(await api<Session>("/api/auth/login", { method: "POST", body: details })),
      logout: () => keep(null),
      call: async (path, options) => {
        try {
          return await api(path, { ...options, token: session?.token });
        } catch (error) {
          if (error instanceof ApiError && error.status === 401 && session) keep(null);
          throw error;
        }
      },
    }),
    [session, keep],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth must be used inside AuthProvider");
  return auth;
}

/** Where to go after logging in: the page the fan came from, if it is a page of this app. */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
