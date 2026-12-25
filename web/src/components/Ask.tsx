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

// What the browser's speech recognition reports for each thing it hears.
type HeardEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: HeardEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
// Messages for the ways listening can fail; "aborted" is the fan stopping it, so it says nothing.
const VOICE_ERRORS: Record<string, string | null> = {
  "not-allowed": "Microphone access is blocked. Allow it for this site, or type your question.",
  "service-not-allowed": "Microphone access is blocked. Allow it for this site, or type your question.",
  "no-speech": "Didn't catch that. Tap the mic to try again, or type your question.",
  aborted: null,
};

/** The browser's speech recognition, or null where it has none (the mic button is then left out). */
function speechRecognition(): (new () => Recognition) | null {
  const scope = globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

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
  const [Voice] = useState(speechRecognition);
  const [listening, setListening] = useState(false);
  const recognizer = useRef<Recognition | null>(null);
  // Listening ends in a browser callback, which must ask with the current state, not the first render's.
  const askLatest = useRef<(question: string) => Promise<void>>(async () => {});

  // Leaving the tab stops the microphone.
  useEffect(() => () => recognizer.current?.abort(), []);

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

  askLatest.current = ask;

  /** Starts listening; tapped again, stops. What is heard fills the box and is asked once the fan stops speaking. */
  const listen = () => {
    if (recognizer.current) {
      recognizer.current.stop();
      return;
    }
    if (!Voice) return;
    const recognition = new Voice();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    let heard = "";
    let done = false;
    recognition.onresult = (event) => {
      const results = Array.from(event.results);
      heard = results.map((result) => result[0]?.transcript ?? "").join("").trim().slice(0, MAX_LENGTH);
      done = results.every((result) => result.isFinal);
      setDraft(heard);
    };
    recognition.onerror = (event) => {
      const message = event.error in VOICE_ERRORS
        ? VOICE_ERRORS[event.error]
        : "Voice input isn't working right now. Type your question instead.";
      if (message) setTrouble({ message, until: null });
    };
    recognition.onend = () => {
      recognizer.current = null;
      setListening(false);
      if (done && heard) void askLatest.current(heard);
    };
    recognizer.current = recognition;
    setTrouble(null);
    setListening(true);
    recognition.start();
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
              <input id="ask-box" type="text" maxLength={MAX_LENGTH} placeholder={listening ? "Listening…" : "Ask a question…"} value={draft}
                onChange={(event) => setDraft(event.target.value)} aria-describedby="ask-count" autoComplete="off" />
              <span id="ask-count" className="chat-count ask-count">{draft.length}/{MAX_LENGTH}</span>
              {Voice && (
                <button type="button" className="ask-mic" aria-label="Ask by voice" aria-pressed={listening} onClick={listen}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
                  </svg>
                </button>
              )}
              <button type="submit" className="chat-send ask-send">Ask</button>
            </div>
          </form>
          <span role="status" className="visually-hidden">{listening ? "Listening…" : ""}</span>
        </>
      ) : (
        <div className="chat-form">
          <Link to={`/login?next=${encodeURIComponent(pathname)}`} className="button-outline chat-login">Log in to ask</Link>
        </div>
      )}
    </div>
  );
}
