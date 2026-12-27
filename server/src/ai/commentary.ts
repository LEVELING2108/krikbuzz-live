import { RateLimiter } from "../chat/rate-limit.js";
import type { Ball } from "../matches/balls.js";
import { PLAYERS } from "../simulator/engine.js";
import type { Generate } from "./generate.js";
import { withTimeout } from "./timeout.js";

type BallFacts = Pick<Ball, "seq" | "batter" | "bowler" | "runs" | "extraType" | "wicket">;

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
      return { 0: "no run", 1: "a single", 4: "a FOUR", 6: "a SIX" }[runs] ?? `${runs} runs`;
  }
}

/** The ways to word a ball's result from its facts alone. Every result has at least two. */
function wordings({ batter, bowler, runs, extraType, wicket }: BallFacts): string[] {
  if (wicket) {
    return [
      `OUT! ${bowler} gets ${batter}.`,
      `WICKET! ${bowler} strikes, and ${batter} has to go.`,
      `${batter} is out! ${bowler} has the wicket.`,
      `Big moment: ${bowler} dismisses ${batter}!`,
    ];
  }
  switch (extraType) {
    case "wide":
      return runs > 1
        ? [`Wide from ${bowler}, ${runs} runs added.`, `A costly wide: ${bowler} gives away ${runs} runs.`]
        : [`Wide from ${bowler}.`, `${bowler} strays, and it's called wide.`, `That's a wide, and ${bowler} gives away a run.`];
    case "no-ball": {
      const hit = runs - 1; // The no-ball itself is one run.
      if (hit === 0) return [`No-ball from ${bowler}.`, `${bowler} oversteps: no-ball.`];
      const shot = hit === 4 ? "a FOUR" : hit === 6 ? "a SIX" : `${hit} more`;
      return [
        `No-ball from ${bowler}, and ${batter} hits ${shot} off it!`,
        `${bowler} oversteps, and ${batter} makes it worse with ${shot}!`,
      ];
    }
    case "bye":
    case "leg-bye": {
      const extras = `${runs} ${runs === 1 ? extraType : `${extraType}s`}`;
      return [`${bowler} to ${batter}, ${extras}.`, `${extras} added, with ${bowler} bowling to ${batter}.`];
    }
  }
  switch (runs) {
    case 0:
      return [
        `${bowler} to ${batter}, no run.`,
        `Nothing doing: ${bowler} keeps ${batter} quiet.`,
        `Dot ball! ${batter} can't get ${bowler} away.`,
        `${batter} can't score, and ${bowler} wins the battle.`,
        `No run there for ${batter} against ${bowler}.`,
      ];
    case 1:
      return [
        `${bowler} to ${batter}, a single.`,
        `${batter} takes a single off ${bowler}.`,
        `Just the one run for ${batter} off ${bowler}.`,
        `A single, and ${batter} keeps the scoreboard moving against ${bowler}.`,
        `${bowler} gives up a single to ${batter}.`,
      ];
    case 4:
      return [
        `${bowler} to ${batter}, FOUR!`,
        `FOUR! ${batter} finds the boundary off ${bowler}.`,
        `${batter} hits ${bowler} for FOUR!`,
        `To the boundary! FOUR for ${batter} off ${bowler}.`,
      ];
    case 6:
      return [
        `${bowler} to ${batter}, SIX!`,
        `SIX! ${batter} takes ${bowler} for the maximum.`,
        `${batter} launches ${bowler} over the rope for SIX!`,
        `That's huge! ${batter} hits ${bowler} for SIX.`,
      ];
    default:
      return [
        `${bowler} to ${batter}, ${runs} runs.`,
        `${batter} picks up ${runs} runs off ${bowler}.`,
        `${runs} runs there for ${batter} against ${bowler}.`,
      ];
  }
}

/**
 * A commentary line built from the ball alone, used whenever the AI line is not available. The
 * wording changes from one ball to the next, but is always the same for the same ball: that is how
 * the server tells a built line from an AI one.
 */
export function templateLine(ball: BallFacts): string {
  const lines = wordings(ball);
  return lines[ball.seq % lines.length]!;
}

/** Words an AI line can begin with, and example lines, for a ball's result. */
function styleOf(ball: BallFacts): { starts: string[]; examples: string[] } {
  const { batter, bowler, runs, extraType, wicket } = ball;
  if (wicket) {
    return {
      starts: ["Gone!", bowler, "Out!", batter],
      examples: [`${bowler} strikes, and ${batter} has to walk.`, `${batter} is out, and ${bowler} is thrilled.`, `The big wicket! ${bowler} gets ${batter}.`],
    };
  }
  switch (extraType) {
    case "wide":
      return {
        starts: [bowler, "Wide!"],
        examples: [`${bowler} loses control, and it's a wide.`, `Wayward from ${bowler}, a wide to ${batter}.`],
      };
    case "no-ball":
      return {
        starts: [bowler, "No-ball!", batter],
        examples: [`${bowler} oversteps, a no-ball to ${batter}.`, `A gift from ${bowler}, a no-ball to ${batter}.`],
      };
    case "bye":
    case "leg-bye":
      return {
        starts: [bowler, batter],
        examples: [`Off ${bowler}, and it's ${resultOf(ball)}.`, `It's ${resultOf(ball)}, with ${batter} facing ${bowler}.`],
      };
  }
  switch (runs) {
    case 0:
      return {
        starts: ["Nothing doing!", batter, "Dot ball!", bowler],
        examples: [`${bowler} wins the battle, and ${batter} gets nothing.`, `${batter} has no answer to ${bowler}.`, `Tight from ${bowler}, and ${batter} is kept waiting.`],
      };
    case 1:
      return {
        starts: [batter, bowler, "Easily done!"],
        examples: [`${batter} sneaks a single off ${bowler}.`, `${bowler} concedes a single to ${batter}.`, `Just a single for ${batter} off ${bowler}.`],
      };
    case 4:
      return {
        starts: ["What a hit!", batter, "Boundary!", bowler],
        examples: [`${batter} takes on ${bowler} and wins, FOUR!`, `${bowler} is punished by ${batter}, that's FOUR.`, `Glorious from ${batter}, FOUR off ${bowler}!`],
      };
    case 6:
      return {
        starts: ["Massive!", batter, "Huge!", bowler],
        examples: [`${batter} launches ${bowler} for SIX!`, `${bowler} can only watch as ${batter} clears the rope, SIX!`, `Enormous from ${batter}, SIX off ${bowler}!`],
      };
    default:
      return {
        starts: [batter, bowler],
        examples: [`${batter} hustles, and ${bowler} concedes ${runs}.`, `${bowler} gives up ${runs}, and ${batter} will take that.`],
      };
  }
}

/** The words a ball's line should begin with, so that neighbouring balls don't all open alike. */
function startOf(ball: BallFacts): string {
  const { starts } = styleOf(ball);
  return starts[ball.seq % starts.length]!;
}

// "start" holds the very words to begin with, not a description of them: told to begin "with the
// bowler's name", the small model wrote "With the bowler's name, ...".
const STYLE = `Sound like a commentator on live TV: short, vivid and natural, at most 20 words. Match the
energy to the result: excited for a FOUR or a SIX, dramatic for a wicket, brief and dry for no run.
The sentence must begin with the exact words in "start". Never write "bowls to", "delivers to" or
"resulting in". Say the result once only, never twice in different words.`;

const RULES = `Use only the facts given: the bowler, the batter and the result. Do not describe the weather or
conditions, the pitch, the delivery (its length, line, pace or type), the shot, where the ball went,
fielders, the keeper, the umpire, or how a batter got out: the facts do not say. Do not mention the
score, totals, overs, records, milestones, partnerships, free hits, other players, or what came
before or after the ball. Write any number as digits.`;

/** The instruction for one ball. Its examples fit the ball, and open differently from the line asked
 * for, because a small model copies an example whole when it can. */
function instructionFor(ball: BallFacts): string {
  const examples = styleOf(ball).examples.filter((example) => !example.startsWith(startOf(ball)));
  return `You are a lively cricket commentator. Write one sentence about the single ball
described in the JSON input.

${STYLE}

Lines in the right style for this result. Write your own, do not copy them:
${examples.map((example) => `- ${example}`).join("\n")}

${RULES}

Reply with the sentence only, as plain text.`;
}

// A batch has balls of every result, so its examples use placeholders in place of the names. A line
// that keeps a placeholder is rejected.
const BATCH_INSTRUCTION = `You are a lively cricket commentator. The input is a JSON list of balls.
Write one sentence for each ball, from that ball's facts only. Vary the wording: no two lines in the
list should read alike.

${STYLE}

Examples of the style, with BOWLER and BATTER in place of the names. Write your own words, do not copy
them, and always use the real names:
- no run: Nothing doing! BOWLER keeps BATTER quiet.
- a single: BATTER sneaks a single off BOWLER.
- 2 runs: BATTER hustles, and BOWLER concedes 2.
- a FOUR: What a hit! BATTER takes on BOWLER and wins, FOUR!
- a SIX: Massive! BATTER launches BOWLER for SIX!
- OUT: Gone! BOWLER strikes and BATTER has to walk.
- a wide: BOWLER loses control, and it's a wide.

${RULES}

Reply with a JSON list of strings, one per ball, in the same order, and nothing else.`;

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
        ai({ instruction: instructionFor(ball), input: JSON.stringify(facts), maxOutputTokens: 100 }),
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

/** What the AI is told about a ball: only what happened, each fact once, and how to begin. Given a
 * fact twice it wrote it twice ("2 runs, 2 runs"); told of "none" extras it wrote "no extras". */
function factsOf(ball: BallFacts) {
  return {
    bowler: ball.bowler,
    batter: ball.batter,
    result: resultOf(ball),
    start: startOf(ball),
  };
}

/**
 * Commentary for balls nobody was watching, written in one AI call: far fewer calls than one per
 * ball, so the free quotas cover every ball. A reply with the wrong number of lines can't be matched
 * to its balls, so the batch is asked for once more in two halves: shorter lists are easier to get
 * right. Each line is checked like a live one. Returns the accepted lines by seq; a ball with no
 * line keeps its template. Never throws.
 */
export function createBatchCommentator(
  ai: Generate | null,
  { timeoutMs = 60_000 }: { timeoutMs?: number } = {},
): (balls: BallFacts[]) => Promise<Map<number, string>> {
  /** The AI's reply for these balls: one text per ball, or null if it was not such a list. */
  async function ask(generate: Generate, balls: BallFacts[]): Promise<string[] | null> {
    const reply = await withTimeout(
      generate({
        instruction: BATCH_INSTRUCTION,
        input: JSON.stringify(balls.map(factsOf)),
        maxOutputTokens: 200 + 60 * balls.length,
      }),
      timeoutMs,
    );
    if ("refused" in reply) return [];
    const texts = parseList(reply.text);
    return texts?.length === balls.length ? texts : null;
  }

  async function write(balls: BallFacts[], lines: Map<number, string>, mayHalve: boolean): Promise<void> {
    if (!ai || balls.length === 0) return;
    try {
      const texts = await ask(ai, balls);
      if (!texts) {
        const halve = mayHalve && balls.length > 1;
        console.warn(
          `AI batch commentary was not a list of ${balls.length} lines, so ` +
            (halve ? "it is asked for again in two halves" : "the templates stay"),
        );
        if (!halve) return;
        // One after the other, to go easy on the free per-minute limits.
        const middle = Math.ceil(balls.length / 2);
        await write(balls.slice(0, middle), lines, false);
        await write(balls.slice(middle), lines, false);
        return;
      }
      if (texts.length === 0) return; // Refused.
      const before = lines.size;
      balls.forEach((ball, i) => {
        const line = checkedLine(texts[i]!, ball);
        if (line) lines.set(ball.seq, line);
      });
      const rejected = balls.length - (lines.size - before);
      if (rejected > 0) {
        console.warn(`${rejected} of ${balls.length} AI batch lines were rejected, so those keep the template`);
      }
    } catch (error) {
      console.error("AI batch commentary failed, so the templates stay:", (error as Error).message);
    }
  }

  return async (balls) => {
    const lines = new Map<number, string>();
    await write(balls, lines, true);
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
  "\\b(free hit|off the mark|spell|first|last|second|third|previous|next|again|another|fifty|half-century|century|hundred|" +
    "milestone|record|partnership|career|debut|season|today|innings|target|chase)\\b",
  "i",
);

// Details the ball data never has: conditions, the pitch, the delivery, the shot, the field and how
// a batter got out (the data only says out). A line with any of them made something up.
const INVENTED_DETAIL = new RegExp(
  "\\b(overcast|cloud|cloudy|clouds|rain|sun|sunny|wind|windy|dew|humid|weather|conditions|crowd|stadium|" +
    "pitch|crease|pads|full|fuller|full-length|full toss|short|length|yorker|bouncer|bumper|line|" +
    "(?:leg|off)[- ]side|outside off|off stump|leg stump|stumps|pace|slower|spin|spinner|swing|seam|googly|" +
    "glide|glides|glided|drive|drives|driven|pull|pulls|pulled|cut|cuts|sweep|sweeps|swept|flick|flicks|flicked|glance|glances|" +
    "clip|clips|clipped|hook|hooks|hooked|nudge|nudges|nudged|edge|edges|edged|nick|nicked|" +
    "defend|defends|defended|block|blocks|blocked|" +
    "cover|covers|point|mid-wicket|midwicket|mid-on|mid-off|long-on|long-off|fine leg|square leg|third man|" +
    "slip|slips|gully|keeper|fielder|fielders|down the ground|down the track|young|own bowling|umpire|umpires|" +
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

// Correct but flat: phrases that made most lines sound the same, brackets copied from the facts, and
// the placeholders of the examples in the instruction.
const FLAT =
  /\b(bowls|delivers)( (the|a) (ball|delivery))? to\b|\bresult(s|ing|ed) in\b|\bsingle runs?\b|\b(0|zero) runs?\b|[()[\]{}]/i;
const PLACEHOLDER = /\b(BOWLER|BATTER)\b/;
// Our own instruction, written out in the line.
const READ_ALOUD = /\b(bowler|batter)'s name\b|\bthe result itself\b/i;

/** A line without the name of the "start" field, which the small live model writes before the words
 * in it: "Start Aarav Mehta takes a single." */
function withoutLabel(line: string) {
  const rest = line.replace(/^start\b[\s:,-]*(?:"([^"]*)")?/i, "$1");
  return rest === line ? line : rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Whether a line has the two players the wrong way round: runs come off the bowler, and only the
 * bowler concedes them. */
function swapsPlayers(line: string, batter: string) {
  const name = `(?:${batter}|${batter.split(" ").at(-1)})`;
  return new RegExp(`\\boff ${name}\\b|\\b${name} (concedes|gives up)\\b`).test(line);
}

/** Whether a line says the ball's runs more than once, as in "2 runs, 2 runs" or "a single for 1". */
function repeatsRuns(line: string, numbers: number[]) {
  return numbers.length + (line.match(/\bsingles?\b/gi) ?? []).length > 1;
}

/**
 * The AI's line if it is one short line whose numbers, in digits or words, all come from the facts,
 * that names the ball's batter or bowler (so not just "Dot ball!") and no other player, makes no claim
 * the ball data can't back up, claims no extra or wicket the ball didn't have, does not call the runs
 * something they weren't, and is neither flat nor repetitive. Otherwise null.
 */
export function checkedLine(text: string, ball: BallFacts): string | null {
  const { runs } = ball;
  const line = withoutLabel(text.trim().replace(/^["']|["']$/g, "").trim());
  if (!line || line.length > MAX_LENGTH || /\n/.test(line)) return null;
  if (NOT_IN_THE_DATA.test(line) || INVENTED_DETAIL.test(line)) return null;
  if (!rightExtrasAndWicket(line, ball) || swapsPlayers(line, ball.batter)) return null;
  if (![ball.batter, ball.bowler].some((name) => name.split(" ").some((part) => line.includes(part)))) return null;
  const others = PLAYERS.filter((name) => name !== ball.batter && name !== ball.bowler);
  const own = new Set([ball.batter, ball.bowler].flatMap((name) => name.split(" ")));
  const named = others.flatMap((name) => name.split(" ")).filter((part) => !own.has(part));
  if (named.some((part) => new RegExp(`\\b${part}\\b`).test(line))) return null;
  const digits = (line.match(/\d+/g) ?? []).map(Number);
  const words = (line.toLowerCase().match(NUMBER_WORDS) ?? []).map((word) => NUMBERS.indexOf(word));
  if (runs > 0 && /\b(dot ball|maiden)\b/i.test(line)) return null;
  if (runs < 4 && /\bboundar(y|ies)\b/i.test(line)) return null;
  if (runs < 6 && /\bmaximum\b/i.test(line)) return null;
  if (runs !== 1 && /\bsingles?\b/i.test(line)) return null;
  const numbers = [...digits, ...words];
  if (FLAT.test(line) || PLACEHOLDER.test(line) || READ_ALOUD.test(line) || repeatsRuns(line, numbers)) return null;
  return numbers.every((number) => number === runs) ? line : null;
}
