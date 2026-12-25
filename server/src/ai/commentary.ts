import { RateLimiter } from "../chat/rate-limit.js";
import type { Ball } from "../matches/balls.js";
import { PLAYERS } from "../simulator/engine.js";
import type { Generate } from "./generate.js";
import { withTimeout } from "./timeout.js";

type BallFacts = Pick<Ball, "batter" | "bowler" | "runs" | "extraType" | "wicket">;

const runsOffBat: Record<number, string> = { 0: "no run", 1: "a single", 4: "FOUR!", 6: "SIX!" };

/** What a ball did, in plain words, for the AI to describe. */
export function resultOf({ runs, extraType, wicket }: BallFacts): string {
  if (wicket) return "OUT, the batter is dismissed";
  switch (extraType) {
    case "wide":
    case "no-ball":
      return runs === 1 ? `a ${extraType}, 1 run` : `a ${extraType}, ${runs} runs in all`;
    case "bye":
    case "leg-bye":
      return runs === 1 ? `1 ${extraType}` : `${runs} ${extraType}s`;
    default:
      return { 0: "no run (a dot ball)", 1: "a single", 4: "a FOUR", 6: "a SIX" }[runs] ?? `${runs} runs`;
  }
}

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
bowler, the batter, the runs the ball added and its result, plus the extra or the wicket when there
is one. Describe only what happened, and do not invent details such as edges, fielders, the keeper
or how the over went. Do not describe the weather or conditions, the pitch, the delivery (its length,
line, pace or type), the shot, where the ball went, or how a batter got out: the facts do not say. Write any number as digits. Do not mention the score, totals, overs, records, milestones,
partnerships, free hits, other players, or what came before or after this ball: the facts do not
say. Plain text only.`;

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

    const facts = factsOf(ball);
    try {
      const reply = await withTimeout(
        ai({ instruction: INSTRUCTION, input: JSON.stringify(facts), maxOutputTokens: 100 }),
        timeoutMs,
      );
      if ("refused" in reply) return fallback;
      const line = checkedLine(reply.text, ball);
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

/** What the AI is told about a ball: only what happened. A "none" extra or a false wicket would be
 * echoed back as "no extras", so they are left out. */
function factsOf(ball: BallFacts) {
  return {
    bowler: ball.bowler,
    batter: ball.batter,
    runs: ball.runs,
    result: resultOf(ball),
    ...(ball.extraType !== "none" && { extra: ball.extraType }),
    ...(ball.wicket && { wicket: true }),
  };
}

const BATCH_INSTRUCTION = `You are a lively cricket commentator. The input is a JSON list of balls.
Write one sentence of commentary, at most 25 words, for each ball, from that ball's facts only:
the bowler, the batter, the runs the ball added and its result, plus the extra or the wicket when
there is one. Describe only what happened, and do not invent details such as edges, fielders, the
keeper or how the over went. Do not describe the weather or conditions, the pitch, the delivery (its
length, line, pace or type), the shot, where the ball went, or how a batter got out. Write any number as digits. Do not mention the score, totals, overs,
records, milestones, partnerships, free hits, other players, or what came before or after a ball:
the facts do not say. Reply with a JSON list of strings, one per ball, in the same order, and
nothing else.`;

/**
 * Commentary for balls nobody was watching, written in one AI call: far fewer calls than one per
 * ball, so the free quotas cover every ball. Each line is checked like a live one. Returns the
 * accepted lines by seq; a ball with no line keeps its template. Never throws.
 */
export function createBatchCommentator(
  ai: Generate | null,
  { timeoutMs = 60_000 }: { timeoutMs?: number } = {},
): (balls: (BallFacts & { seq: number })[]) => Promise<Map<number, string>> {
  return async (balls) => {
    const lines = new Map<number, string>();
    if (!ai || balls.length === 0) return lines;
    try {
      const reply = await withTimeout(
        ai({
          instruction: BATCH_INSTRUCTION,
          input: JSON.stringify(balls.map(factsOf)),
          maxOutputTokens: 200 + 60 * balls.length,
        }),
        timeoutMs,
      );
      if ("refused" in reply) return lines;
      const texts = parseList(reply.text);
      if (!texts || texts.length !== balls.length) {
        console.warn(`AI batch commentary was not a list of ${balls.length} lines, so the templates stay`);
        return lines;
      }
      balls.forEach((ball, i) => {
        const line = checkedLine(texts[i]!, ball);
        if (line) lines.set(ball.seq, line);
      });
      if (lines.size < balls.length) {
        console.warn(`${balls.length - lines.size} of ${balls.length} AI batch lines were rejected, so those keep the template`);
      }
    } catch (error) {
      console.error("AI batch commentary failed, so the templates stay:", (error as Error).message);
    }
    return lines;
  };
}

/** A JSON list of strings, even inside a Markdown code block, or null. */
function parseList(text: string): string[] | null {
  const json = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
  } catch {
    return null;
  }
}

// Claims the ball data can never back up: what came before or after it, and the match around it.
const NOT_IN_THE_DATA = new RegExp(
  "\\b(free hit|first|last|second|third|previous|next|again|another|fifty|half-century|century|hundred|" +
    "milestone|record|partnership|career|debut|season|today|innings|target|chase)\\b",
  "i",
);

// Details the ball data never has: conditions, the pitch, the delivery, the shot, the field and how
// a batter got out (the data only says out). A line with any of them made something up.
const INVENTED_DETAIL = new RegExp(
  "\\b(overcast|cloud|cloudy|clouds|rain|sun|sunny|wind|windy|dew|humid|weather|conditions|crowd|stadium|" +
    "pitch|crease|pads|full|fuller|full-length|full toss|short|length|yorker|bouncer|bumper|line|" +
    "outside off|off stump|leg stump|stumps|pace|slower|spin|spinner|swing|seam|googly|" +
    "drive|drives|driven|pull|pulls|pulled|cut|cuts|sweep|sweeps|swept|flick|flicks|flicked|glance|glances|" +
    "clip|clips|clipped|hook|hooks|hooked|nudge|nudges|nudged|edge|edges|edged|nick|nicked|" +
    "defend|defends|defended|block|blocks|blocked|" +
    "cover|covers|point|mid-wicket|midwicket|mid-on|mid-off|long-on|long-off|fine leg|square leg|third man|" +
    "slip|slips|gully|keeper|fielder|fielders|down the ground|umpire|umpires|" +
    "caught|catch|lbw|leg before|stumped|run out|clean bowled|bowled him)\\b",
  "i",
);

// Each extra by the words for it. A line naming one must be about a ball with that extra.
const EXTRA_WORDS: [Ball["extraType"], RegExp][] = [
  ["wide", /\bwides?\b/i],
  ["no-ball", /\bno[- ]balls?\b|\boversteps?\b/i],
  ["leg-bye", /\bleg[- ]byes?\b/i],
  ["bye", /(?<!leg[- ])\bbyes?\b/i],
];
// An extra of any kind, which a ball with none can't have.
const ANY_EXTRA = /\bextras?\b/i;
// A wicket, which only a wicket ball can claim. "Out of the ground" is a six, not a wicket.
const WICKET_CLAIM = /\b(wickets?|dismiss(ed|al)?|departs?)\b|\bout\b(?!\s+of\b)/i;

/** Whether what a line says about extras and a wicket matches the ball. */
function rightExtrasAndWicket(line: string, { extraType, wicket }: BallFacts) {
  if (extraType === "none" && ANY_EXTRA.test(line)) return false;
  if (EXTRA_WORDS.some(([type, words]) => type !== extraType && words.test(line))) return false;
  return wicket || !WICKET_CLAIM.test(line);
}

/**
 * The AI's line if it is one short line whose numbers, in digits or words, all come from the facts,
 * that names no player but the ball's batter and bowler, makes no claim the ball data can't back up,
 * claims no extra or wicket the ball didn't have, and does not call a scoring ball a dot ball.
 * Otherwise null.
 */
export function checkedLine(text: string, ball: BallFacts): string | null {
  const { runs } = ball;
  const line = text.trim().replace(/^["']|["']$/g, "").trim();
  if (!line || line.length > MAX_LENGTH || /\n/.test(line)) return null;
  if (NOT_IN_THE_DATA.test(line) || INVENTED_DETAIL.test(line)) return null;
  if (!rightExtrasAndWicket(line, ball)) return null;
  const others = PLAYERS.filter((name) => name !== ball.batter && name !== ball.bowler);
  const own = new Set([ball.batter, ball.bowler].flatMap((name) => name.split(" ")));
  const named = others.flatMap((name) => name.split(" ")).filter((part) => !own.has(part));
  if (named.some((part) => new RegExp(`\\b${part}\\b`).test(line))) return null;
  const digits = (line.match(/\d+/g) ?? []).map(Number);
  const words = (line.toLowerCase().match(NUMBER_WORDS) ?? []).map((word) => NUMBERS.indexOf(word));
  if (runs > 0 && /\b(dot ball|maiden)\b/i.test(line)) return null;
  return [...digits, ...words].every((number) => number === runs) ? line : null;
}
