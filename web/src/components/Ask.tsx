import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { ApiError } from "../api";
import { useAuth } from "../auth";

const MAX_LENGTH = 200;
// The questions and answers kept on screen, oldest dropped first.
const KEPT = 4;
const SUGGESTIONS = [
  "Who is the top scorer?",
  "What's the score?",
  "Who has the most wickets?",
  "How many sixes?",
  "How many runs are needed?",
];
// The server's replies when the match's data can't answer: shown as a refusal, not as an answer.
const REFUSALS = [
  "I can only answer from this match's data, and it doesn't cover that.",
  "No balls have been bowled yet, so there is nothing to answer from.",
];

type Turn = { key: number; question: string; answer: string | null };
type Trouble = { message: string; until: number | null };

/** Ask the match: questions about the match, answered only from its stored data. */
export function Ask({ matchId }: { matchId: string }) {
  const { user, call } = useAuth();
  const { pathname } = useLocation();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const nextKey = useRef(1);
  const end = useRef<HTMLDivElement>(null);

  // The slow-down countdown moves on by itself.
  useEffect(() => {
    if (!trouble?.until) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [trouble]);

  // The newest answer stays in view. A block body, so the Promise browsers return isn't taken as a cleanup.
  useEffect(() => {
    void end.current?.scrollIntoView?.({ block: "end" });
  }, [turns]);

  const ask = async (asked: string) => {
    const question = asked.trim();
    if (!question) return;
    const key = nextKey.current++;
    setTurns((list) => [...list, { key, question, answer: null }].slice(-KEPT));
    setDraft("");
    setTrouble(null);
    try {
      const { answer } = await call<{ answer: string }>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: "POST", body: { question },
      });
      setTurns((list) => list.map((t) => (t.key === key ? { ...t, answer } : t)));
    } catch (failure) {
      // Nothing was answered: the question goes back in the box to try again.
      setTurns((list) => list.filter((t) => t.key !== key));
      setDraft(question);
      const message = failure instanceof Error ? failure.message : "Something went wrong. Try again.";
      const wait = failure instanceof ApiError && failure.status === 429 ? failure.retryAfter ?? 60 : null;
      setTrouble({ message, until: wait === null ? null : Date.now() + wait * 1000 });
      setNow(Date.now());
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void ask(draft);
  };

  const wait = trouble?.until ? Math.ceil((trouble.until - now) / 1000) : 0;
  const showTrouble = trouble && (trouble.until === null || wait > 0);

  return (
    <div className="ask">
      <div className="ask-scroll" role="region" aria-label="Ask the match">
        {turns.length === 0 && (
          <p className="ask-intro">
            Ask about this match: the score, top scorers, wickets, sixes, what's needed. Answers come only from the
            match's own data, and it says so when the data can't answer.
          </p>
        )}
        {/* Kept even when empty: screen readers ignore a live region that appears with text in it. */}
        <ol className="ask-turns" aria-label="Questions and answers" aria-live="polite">
          {turns.map((turn) => (
            <li key={turn.key} className="ask-turn">
              <div className="ask-question">{turn.question}</div>
              {turn.answer === null ? (
                <div role="status" className="ask-thinking">
                  <span className="ask-dots" aria-hidden="true"><span /><span /><span /></span>Thinking…
                </div>
              ) : REFUSALS.includes(turn.answer) ? (
                <div className="ask-refusal-card">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                    strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
                  <span className="ask-refusal">{turn.answer}</span>
                </div>
              ) : (
                <div className="ask-answer">{turn.answer}</div>
              )}
            </li>
          ))}
        </ol>
        <div ref={end} />
      </div>
      {showTrouble && (
        <div role="alert" className="chat-slow">
          <span>{trouble.message}</span>
          {trouble.until !== null && <span className="num">{wait}s</span>}
        </div>
      )}
      {user ? (
        <>
          <div role="group" aria-label="Suggested questions" className="ask-chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="ask-chip" onClick={() => void ask(s)}>{s}</button>
            ))}
          </div>
          <form className="chat-form" onSubmit={onSubmit}>
            <label htmlFor="ask-box" className="visually-hidden">Your question</label>
            <div className="chat-row">
              <input id="ask-box" type="text" maxLength={MAX_LENGTH} placeholder="Ask a question…" value={draft}
                onChange={(event) => setDraft(event.target.value)} aria-describedby="ask-count" autoComplete="off" />
              <span id="ask-count" className="chat-count ask-count">{draft.length}/{MAX_LENGTH}</span>
              <button type="submit" className="chat-send ask-send">Ask</button>
            </div>
          </form>
        </>
      ) : (
        <div className="chat-form">
          <Link to={`/login?next=${encodeURIComponent(pathname)}`} className="button-outline chat-login">Log in to ask</Link>
        </div>
      )}
    </div>
  );
}
