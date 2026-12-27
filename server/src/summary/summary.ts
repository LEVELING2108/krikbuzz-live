import type { Generate } from "../ai/generate.js";
import { withTimeout } from "../ai/timeout.js";
import { matchFacts, type InningsFacts } from "../ask/facts.js";
import type { Ball } from "../matches/balls.js";
import { matchResult } from "../matches/result.js";
import { PLAYERS } from "../simulator/engine.js";

type Delivery = Pick<Ball, "innings" | "batter" | "bowler" | "runs" | "extraType" | "wicket">;

/** What an innings summary may say, all worked out from the stored balls. */
export interface SummaryFacts {
  /** The innings just finished. */
  innings: InningsFacts;
  /** For a first innings: what the other side needs to win. */
  target?: { team: string; runs: number };
  /** For a chase: the first innings it chased, and how the match ended. */
  firstInnings?: InningsFacts;
  result?: string;
}

export interface InningsSummary {
  summary: string;
  highlights: [string, string, string];
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : word.endsWith("x") ? "es" : "s"}`;

/**
 * The facts for innings `innings` of the demo, from the balls of its match. Innings 1 and 2 are
 * the first match, 3 and 4 the next, and so on; balls from other matches are left out.
 */
export function summaryFacts(match: { teamA: string; teamB: string }, balls: Delivery[], innings: number): SummaryFacts {
  const first = innings % 2 === 1 ? innings : innings - 1;
  const these = balls.filter((ball) => ball.innings >= first && ball.innings <= innings);
  const facts = matchFacts(match, these);
  const done = facts.innings.at(-1)!;

  if (innings === first) return { innings: done, target: { team: done.bowlingTeam, runs: done.runs + 1 } };
  return { innings: done, firstInnings: facts.innings[0], result: matchResult(match, these) ?? undefined };
}

/** A summary built from the facts alone: used when the AI is not set up, fails or is rejected. */
export function builtSummary({ innings, target, result }: SummaryFacts): InningsSummary {
  const score = `${innings.runs}/${innings.wickets} in ${innings.overs} overs`;
  const made = `${innings.battingTeam} made ${score}`;
  // The score is the chasing side's, so it follows straight on from the result only if they won.
  const summary = !result
    ? `${made}, setting ${target!.team} ${target!.runs} to win.`
    : result.startsWith(`${innings.battingTeam} won`) ? `${result}, making ${score}.` : `${result}. ${made}.`;

  const top = innings.batters[0]!;
  const bowler = innings.bowlers[0]!;
  return {
    summary,
    highlights: [
      `${top.name} top-scored with ${top.runs} off ${plural(top.balls, "ball")}.`,
      bowler.wickets > 0
        ? `${bowler.name} took ${plural(bowler.wickets, "wicket")} for ${plural(bowler.runs, "run")} in ${bowler.overs} overs.`
        : `${bowler.name} was the tightest bowler, ${plural(bowler.runs, "run")} in ${bowler.overs} overs.`,
      `${plural(innings.fours, "four")} and ${plural(innings.sixes, "six")}, with ${plural(innings.extras, "extra")}.`,
    ],
  };
}

const INSTRUCTION = `You sum up an innings of a cricket match for fans. The input is JSON with the facts
of the innings just finished, worked out from its balls: the team's score, overs, run rate, fours,
sixes and extras, each batter's runs and balls, each bowler's overs, runs and wickets, and either
the target it set or, for a chase, the first innings and the result. Use only these facts. Write
any number as digits, exactly as it appears in the facts, and do not work out new numbers. Name
only players and teams in the facts. Reply with JSON only, in this shape:
{"summary": "one sentence on how the innings went", "highlights": ["...", "...", "..."]}
with exactly 3 highlights, each one short sentence.`;

const MAX_SUMMARY = 220;
const MAX_HIGHLIGHT = 160;

const numbersIn = (text: string) => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** The AI's summary if it is the right shape and says nothing the facts don't; otherwise null. */
function checkedSummary(text: string, facts: SummaryFacts): InningsSummary | null {
  let reply: unknown;
  try {
    reply = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  const { summary, highlights } = (reply ?? {}) as { summary?: unknown; highlights?: unknown };
  if (typeof summary !== "string" || !summary.trim() || summary.length > MAX_SUMMARY) return null;
  if (!Array.isArray(highlights) || highlights.length !== 3) return null;
  if (!highlights.every((h) => typeof h === "string" && h.trim() && h.length <= MAX_HIGHLIGHT)) return null;

  const known = JSON.stringify(facts);
  const lines = [summary, ...(highlights as string[])].map((line) => line.trim());
  const knownNumbers = new Set(numbersIn(known));
  if (!lines.every((line) => numbersIn(line).every((number) => knownNumbers.has(number)))) return null;
  // Any of the simulator's players named must be in the facts.
  const names = PLAYERS.flatMap((name) => name.split(" ")).filter((part) => !known.includes(part));
  if (lines.some((line) => names.some((part) => new RegExp(`\\b${part}\\b`).test(line)))) return null;

  return { summary: lines[0]!, highlights: [lines[1]!, lines[2]!, lines[3]!] };
}

/**
 * Sums up a finished innings with the AI, from the computed facts only. Falls back to the built
 * summary when there is no AI, or it fails, is too slow or says anything the facts don't. Never throws.
 */
export function createSummarizer(ai: Generate | null, { timeoutMs = 20_000 }: { timeoutMs?: number } = {}) {
  return async (facts: SummaryFacts): Promise<InningsSummary> => {
    const built = builtSummary(facts);
    if (!ai) return built;
    try {
      const reply = await withTimeout(
        ai({ instruction: INSTRUCTION, input: JSON.stringify(facts), maxOutputTokens: 400 }),
        timeoutMs,
      );
      if ("refused" in reply) return built;
      const summary = checkedSummary(reply.text, facts);
      if (summary) return summary;
      console.warn("AI innings summary was rejected, so the built one was used:", JSON.stringify(reply.text.slice(0, 300)));
    } catch (error) {
      console.error("AI innings summary failed, so the built one was used:", (error as Error).message);
    }
    return built;
  };
}
