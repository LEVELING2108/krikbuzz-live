import type { Provider } from "./chain.js";

/**
 * What the AI is asked for. "fan": Ask and chat moderation, which a fan is waiting for. "live":
 * commentary on balls someone is watching. "catch-up": lines for recent balls when a fan opens the
 * match. "background": batch commentary and innings summaries.
 */
export type Job = "fan" | "live" | "catch-up" | "background";

// Each free plan has its own daily limit, and the demo match never stops: about 490 innings a day,
// each with a batch and a summary, watched or not. When every job could use every provider, that
// work emptied all four, and Ask and live commentary had none left. So the background jobs never
// use Cloudflare, which live commentary starts with, and only Ask and chat use Groq, whose limit
// is the smallest. Catching up takes a few calls a visit, so it may use Cloudflare, after the
// others. Listed in the order they are tried.
const SHARES: Record<Job, string[]> = {
  fan: ["Gemini", "Groq", "OpenRouter", "Cloudflare"],
  live: ["Cloudflare", "Gemini", "OpenRouter"],
  "catch-up": ["Gemini", "OpenRouter", "Cloudflare"],
  background: ["Gemini", "OpenRouter"],
};

/** The providers a job may use, in order. All of them when none of its own has a key. */
export function providersFor(job: Job, providers: Provider[]): Provider[] {
  const own = SHARES[job].flatMap((name) => providers.filter((provider) => provider.name === name));
  return own.length > 0 ? own : providers;
}
