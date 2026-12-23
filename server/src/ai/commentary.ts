import { RateLimiter } from "../chat/rate-limit.js";
import type { Ball } from "../matches/balls.js";
import type { Generate } from "./generate.js";

type BallFacts = Pick<Ball, "batter" | "bowler" | "runs" | "extraType" | "wicket">;

const runsOffBat: Record<number, string> = { 0: "no run", 1: "a single", 4: "FOUR!", 6: "SIX!" };

/** A commentary line built from the ball alone, used whenever the AI line is not available. */
export function templateLine({ batter, bowler, runs, extraType, wicket }: BallFacts): string {
  if (wicket) return `OUT! ${bowler} gets ${batter}.`;
  switch (extraType) {
    case "wide":
      return runs > 1 ? `Wide from ${bowler}, ${runs} runs added.` : `Wide from ${bowler}.`;
    case "no-ball": {
      const hit = runs - 1; // The no-ball itself is one run.
      if (hit === 0) return `No-ball from ${bowler}.`;
      const shot = hit === 4 ? "a FOUR" : hit === 6 ? "a SIX" : `${hit} more`;
      return `No-ball from ${bowler}, and ${batter} hits ${shot} off it!`;
    }
    case "bye":
    case "leg-bye": {
      const word = runs === 1 ? extraType : `${extraType}s`;
      return `${bowler} to ${batter}, ${runs} ${word}.`;
    }
    default:
      return `${bowler} to ${batter}, ${runsOffBat[runs] ?? `${runs} runs`}${runs === 4 || runs === 6 ? "" : "."}`;
  }
}


const INSTRUCTION = `You are a lively cricket commentator. Write one sentence of commentary, at most
25 words, about the single ball described in the JSON input. Use only the facts given: the
bowler, the batter, the runs it added, any extra and whether it was a wicket. Describe only what
happened: do not say what did not happen, such as "no extras" or "no wicket", and do not invent
details such as edges, fielders, the keeper or how the over went. Write any number as digits. Do
not mention the score, totals, overs, records or anything else that is not in the facts. Plain
text only.`;

const MAX_LENGTH = 200;

interface Options {
  /** How many balls a minute may use the AI; the rest get the template. */
  perMinute?: number;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Commentary for one ball: an AI line when the AI is available, within budget and sticks to the
 * facts, otherwise the template line. Never throws.
 */
export function createCommentator(
  ai: Generate | null,
  { perMinute = 4, timeoutMs = 4000, now = Date.now }: Options = {},
): (ball: BallFacts) => Promise<string> {
  const budget = new RateLimiter(perMinute, 60_000, now);

  return async (ball) => {
    const fallback = templateLine(ball);
    if (!ai || !budget.take(0).allowed) return fallback;

    const facts = {
      bowler: ball.bowler,
      batter: ball.batter,
      runs: ball.runs,
      extra: ball.extraType,
      wicket: ball.wicket,
    };
    try {
      const reply = await withTimeout(
        ai({ instruction: INSTRUCTION, input: JSON.stringify(facts), maxOutputTokens: 100 }),
        timeoutMs,
      );
      if ("refused" in reply) return fallback;
      const line = checkedLine(reply.text, facts.runs);
      if (line) return line;
      console.warn("AI commentary line was rejected, so the template was used:", JSON.stringify(reply.text.slice(0, 300)));
      return fallback;
    } catch (error) {
      console.error("AI commentary failed, so the template was used:", (error as Error).message);
      return fallback;
    }
  };
}

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const NUMBER_WORDS = new RegExp(`\\b(${NUMBERS.join("|")})\\b`, "g");

/** The AI's line if it is one short line whose numbers, in digits or words, all come from the facts, otherwise null. */
function checkedLine(text: string, runs: number): string | null {
  const line = text.trim().replace(/^["']|["']$/g, "").trim();
  if (!line || line.length > MAX_LENGTH || /\n/.test(line)) return null;
  const digits = (line.match(/\d+/g) ?? []).map(Number);
  const words = (line.toLowerCase().match(NUMBER_WORDS) ?? []).map((word) => NUMBERS.indexOf(word));
  return [...digits, ...words].every((number) => number === runs) ? line : null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}
