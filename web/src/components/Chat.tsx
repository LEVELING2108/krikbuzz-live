import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type UIEvent } from "react";
import { Link, useLocation } from "react-router";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import type { ChatMessage } from "../types";
import { ErrorState } from "./States";

const MAX_LENGTH = 280;
// Closer than this to the bottom counts as at the bottom, so new messages scroll in.
const NEAR_BOTTOM_PX = 40;

type History = { kind: "loading" } | { kind: "error" } | { kind: "ready"; messages: ChatMessage[] };
/** A message of this fan's that the server hasn't taken yet, or refused. */
type Own = { key: number; text: string; error: string | null };

/** "just now", "2m ago", "1h ago": how long ago a message was sent. */
export function ago(iso: string, now: number): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

/** The match's fan chat: the latest messages, live ones as they come, and a box to add one. */
export function Chat({ matchId, live }: { matchId: string; live: ChatMessage[] }) {
  const { user, call } = useAuth();
  const { pathname } = useLocation();
  const [history, setHistory] = useState<History>({ kind: "loading" });
  const [own, setOwn] = useState<Own[]>([]);
  const [sent, setSent] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [slowUntil, setSlowUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [unread, setUnread] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const shownCount = useRef(0);
  const nextKey = useRef(1);
  const path = `/api/matches/${encodeURIComponent(matchId)}/chat`;

  const load = useCallback(async () => {
    setHistory({ kind: "loading" });
    try {
      const { messages } = await api<{ messages: ChatMessage[] }>(path);
      setHistory({ kind: "ready", messages });
    } catch {
      setHistory({ kind: "error" });
    }
  }, [path]);
  useEffect(() => void load(), [load]);

  // Times like "2m ago" and the slow-down countdown move on by themselves.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), slowUntil > Date.now() ? 1000 : 30_000);
    return () => clearInterval(timer);
  }, [slowUntil]);

  // The history, the live messages and this fan's own, each once, in the order the server took them.
  const messages = useMemo(() => {
    if (history.kind !== "ready") return [];
    const byId = new Map<number, ChatMessage>();
    for (const m of [...history.messages, ...live, ...sent]) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }, [history, live, sent]);
  const sentIds = useMemo(() => new Set(sent.map((m) => m.id)), [sent]);
  const count = messages.length + own.length;

  // New messages scroll in at the bottom; scrolled up, they are counted for the button instead.
  useLayoutEffect(() => {
    const el = scroller.current;
    const added = count - shownCount.current;
    shownCount.current = count;
    if (!el || added <= 0) return;
    if (atBottom.current) el.scrollTop = el.scrollHeight;
    else setUnread((n) => n + added);
  }, [count]);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (atBottom.current) setUnread(0);
  };

  const toBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setUnread(0);
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const key = nextKey.current++;
    // Shown at once, and taken back if the server refuses it.
    setOwn((list) => [...list.filter((m) => !m.error), { key, text, error: null }]);
    setDraft("");
    atBottom.current = true;
    try {
      const { message } = await call<{ message: ChatMessage }>(path, { method: "POST", body: { text } });
      setSent((list) => [...list, message]);
      setOwn((list) => list.filter((m) => m.key !== key));
    } catch (failure) {
      setDraft(text);
      if (failure instanceof ApiError && failure.status === 429) {
        setOwn((list) => list.filter((m) => m.key !== key));
        setSlowUntil(Date.now() + (failure.retryAfter ?? 10) * 1000);
        setNow(Date.now());
      } else {
        const error = failure instanceof Error ? failure.message : "Something went wrong. Try again.";
        setOwn((list) => list.map((m) => (m.key === key ? { ...m, error } : m)));
      }
    }
  };

  const wait = Math.ceil((slowUntil - now) / 1000);

  return (
    <div className="chat">
      <div className="chat-scroll" ref={scroller} onScroll={onScroll} role="region" aria-label="Chat messages">
        {history.kind === "loading" && <span role="status" className="chat-note">Loading chat</span>}
        {history.kind === "error" && (
          <div className="chat-note"><ErrorState message="Couldn't load the chat." onRetry={() => void load()} /></div>
        )}
        {history.kind === "ready" && count === 0 && <p className="chat-note">No messages yet. Start the chat.</p>}
        {/* Kept even when empty: screen readers ignore a live region that appears with text in it. */}
        {history.kind === "ready" && (
          <ol className="chat-list" aria-label="Fan chat" aria-live="polite">
            {messages.map((m) => {
              const mine = user?.id === m.userId;
              return (
                <li key={m.id} className={`chat-bubble${mine ? " chat-mine" : ""}`}>
                  <div className="chat-meta">
                    <strong>{mine ? "You" : m.name}</strong> · {ago(m.createdAt, now)}
                    {mine && sentIds.has(m.id) && <Tick label="Sent" />}
                  </div>
                  <div className="chat-text">{m.text}</div>
                </li>
              );
            })}
            {own.map((m) => (
              <li key={`own-${m.key}`} className={`chat-bubble chat-mine ${m.error ? "chat-failed" : "chat-pending"}`}>
                {m.error ? (
                  <div className="chat-text"><strong>Not sent.</strong> {m.error}</div>
                ) : (
                  <>
                    <div className="chat-meta"><strong>You</strong> · just now <span className="visually-hidden">Sending</span></div>
                    <div className="chat-text">{m.text}</div>
                  </>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
      {unread > 0 && (
        <button type="button" className="chat-new" onClick={toBottom}>
          {unread === 1 ? "1 new message" : `${unread} new messages`}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
        </button>
      )}
      {wait > 0 && (
        <div role="alert" className="chat-slow">
          <span>Slow down: at most 5 messages every 10 seconds</span>
          <span className="num">{wait}s</span>
        </div>
      )}
      {user ? (
        <form className="chat-form" onSubmit={(event) => void send(event)}>
          <label htmlFor="chat-box" className="visually-hidden">Message</label>
          <div className="chat-row">
            <input id="chat-box" type="text" maxLength={MAX_LENGTH} placeholder="Say something about the match"
              value={draft} onChange={(event) => setDraft(event.target.value)} aria-describedby="chat-count" autoComplete="off" />
            <span id="chat-count" className="chat-count">{draft.length}/{MAX_LENGTH}</span>
            <button type="submit" className="chat-send">Send</button>
          </div>
        </form>
      ) : (
        <div className="chat-form">
          <Link to={`/login?next=${encodeURIComponent(pathname)}`} className="button-outline chat-login">Log in to chat</Link>
        </div>
      )}
    </div>
  );
}

function Tick({ label }: { label: string }) {
  return (
    <>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      <span className="visually-hidden">{label}</span>
    </>
  );
}
