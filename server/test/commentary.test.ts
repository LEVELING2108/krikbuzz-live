import { expect, test, vi } from "vitest";
import { createCommentator, templateLine } from "../src/ai/commentary.js";
import type { Generate } from "../src/ai/generate.js";
import type { Ball } from "../src/matches/balls.js";

const ball = (runs: number, extraType: Ball["extraType"] = "none", wicket = false) => ({
  batter: "Aarav Mehta",
  bowler: "Max Thornton",
  runs,
  extraType,
  wicket,
});

test.each([
  [ball(0), "Max Thornton to Aarav Mehta, no run."],
  [ball(1), "Max Thornton to Aarav Mehta, a single."],
  [ball(2), "Max Thornton to Aarav Mehta, 2 runs."],
  [ball(3), "Max Thornton to Aarav Mehta, 3 runs."],
  [ball(4), "Max Thornton to Aarav Mehta, FOUR!"],
  [ball(6), "Max Thornton to Aarav Mehta, SIX!"],
  [ball(0, "none", true), "OUT! Max Thornton gets Aarav Mehta."],
  [ball(1, "wide"), "Wide from Max Thornton."],
  [ball(5, "wide"), "Wide from Max Thornton, 5 runs added."],
  [ball(1, "no-ball"), "No-ball from Max Thornton."],
  [ball(5, "no-ball"), "No-ball from Max Thornton, and Aarav Mehta hits a FOUR off it!"],
  [ball(1, "bye"), "Max Thornton to Aarav Mehta, 1 bye."],
  [ball(2, "leg-bye"), "Max Thornton to Aarav Mehta, 2 leg-byes."],
])("%o reads %j", (delivery, line) => {
  expect(templateLine(delivery)).toBe(line);
});

/** A stand-in for Gemini that records what it was asked. */
function fakeAi(reply: string | Error | "refused" | "hang") {
  const calls: { instruction: string; input: string }[] = [];
  const generate: Generate = async (request) => {
    calls.push(request);
    if (reply === "hang") return new Promise(() => {});
    if (reply instanceof Error) throw reply;
    if (reply === "refused") return { refused: true };
    return { text: reply };
  };
  return { generate, calls };
}

const four = { ...ball(4), matchId: "demo", seq: 7, innings: 1, over: 3, ball: 2 };

test("the AI line is used when it is a single line built from the facts", async () => {
  const ai = fakeAi('  "Thornton strays onto the pads and Mehta clips it away for 4!"\n');
  const commentate = createCommentator(ai.generate);
  expect(await commentate(four)).toBe("Thornton strays onto the pads and Mehta clips it away for 4!");
});

test.each([
  [ball(4), { runs: 4, result: "a FOUR" }],
  [ball(0), { runs: 0, result: "no run (a dot ball)" }],
  [ball(0, "none", true), { runs: 0, result: "OUT, the batter is dismissed", wicket: true }],
  [ball(2, "wide"), { runs: 2, result: "a wide, 2 runs in all", extra: "wide" }],
  [ball(2, "leg-bye"), { runs: 2, result: "2 leg-byes", extra: "leg-bye" }],
])("the AI is given only what happened on %o", async (delivery, facts) => {
  const ai = fakeAi("Mehta drives.");
  await createCommentator(ai.generate)(delivery);
  expect(JSON.parse(ai.calls[0]!.input)).toEqual({ bowler: "Max Thornton", batter: "Aarav Mehta", ...facts });
  expect(ai.calls[0]!.instruction).toMatch(/only/i);
});

test.each([
  ["a number that is not in the facts", "Mehta hits 4, his 3rd boundary today!"],
  ["a number in words that is not in the facts", "Mehta takes five off it!"],
  ["a dot ball on a ball that scored runs", "A dot ball from Thornton, Mehta pushes it for 4."],
  ["more than one line", "Four!\nWhat a shot."],
  ["an empty reply", "   "],
  ["a reply that is far too long", `Mehta ${"really ".repeat(40)}hits it`],
])("the template is used when the AI line has %s, and the line is logged", async (_label, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(four)).toBe(templateLine(four));
  expect(log).toHaveBeenCalledOnce();
  expect(log.mock.calls[0]![0]).toMatch(/AI commentary line was rejected/);
  log.mockRestore();
});

test.each([
  ["fails", new Error("down")],
  ["refuses", "refused" as const],
])("the template is used when the AI %s", async (_label, reply) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(four)).toBe(templateLine(four));
  log.mockRestore();
});

test("a slow AI is given up on, and the template is used", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const commentate = createCommentator(fakeAi("hang").generate, { timeoutMs: 20 });
  expect(await commentate(four)).toBe(templateLine(four));
  log.mockRestore();
});

test("without an AI, every ball gets the template", async () => {
  expect(await createCommentator(null)(four)).toBe(templateLine(four));
});

test("once the per-minute budget is spent, the template is used without asking the AI", async () => {
  let now = 0;
  const ai = fakeAi("Mehta drives.");
  const commentate = createCommentator(ai.generate, { perMinute: 2, now: () => now });
  await commentate(four);
  await commentate(four);
  expect(await commentate(four)).toBe(templateLine(four));
  expect(ai.calls).toHaveLength(2);
  now += 60_000;
  expect(await commentate(four)).toBe("Mehta drives.");
});

test("a number in words is fine when it matches the runs", async () => {
  const commentate = createCommentator(fakeAi("Mehta clips it away for four.").generate);
  expect(await commentate(four)).toBe("Mehta clips it away for four.");
});
