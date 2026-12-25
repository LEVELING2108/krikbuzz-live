import { expect, test, vi } from "vitest";
import { createBatchCommentator, createCommentator, templateLine } from "../src/ai/commentary.js";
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
  const ai = fakeAi('  "Thornton to Mehta, and that races away for 4!"\n');
  const commentate = createCommentator(ai.generate);
  expect(await commentate(four)).toBe("Thornton to Mehta, and that races away for 4!");
});

test.each([
  [ball(4), { runs: 4, result: "a FOUR" }],
  [ball(0), { runs: 0, result: "no run (a dot ball)" }],
  [ball(0, "none", true), { runs: 0, result: "OUT, the batter is dismissed", wicket: true }],
  [ball(2, "wide"), { runs: 2, result: "a wide, 2 runs in all", extra: "wide" }],
  [ball(2, "leg-bye"), { runs: 2, result: "2 leg-byes", extra: "leg-bye" }],
])("the AI is given only what happened on %o", async (delivery, facts) => {
  const ai = fakeAi("Mehta scores.");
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
  ["another player's name", "Mehta hits it for 4 past Rohan Desai."],
  ["another player's surname", "Mehta hits 4, and Desai applauds."],
  ["a free hit, which the ball data never says", "Mehta smashes 4 off the free hit!"],
  ["what came before, which the ball data never says", "Thornton's first ball, and Mehta hits it for 4."],
  ["a milestone, which the ball data never says", "Mehta brings up his fifty with a crisp 4."],
  ["a partnership, which the ball data never says", "Mehta's 4 lifts the partnership nicely."],
])("the template is used when the AI line has %s, and the line is logged", async (_label, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(four)).toBe(templateLine(four));
  expect(log).toHaveBeenCalledOnce();
  expect(log.mock.calls[0]![0]).toMatch(/AI commentary line was rejected/);
  log.mockRestore();
});

// Lines like these came back from the AI on the live link. The ball data has no weather, pitch,
// delivery, shot, field or mode of dismissal, so each one invents a detail.
test.each([
  ["the weather", ball(0), "Thornton delivers a dot ball to Mehta, a tight overcast delivery leaves him without any runs."],
  ["the delivery's length", ball(1), "Thornton delivers a full-length ball, and Mehta responds with a single."],
  ["where the ball went", ball(1), "Mehta takes 1, sending it down the ground."],
  ["the shot", ball(4), "Mehta drives Thornton for 4!"],
  ["a fielding position", ball(4), "Mehta finds the gap through the covers for 4."],
  ["the kind of delivery", ball(6), "Thornton bowls a bouncer and Mehta sends it for 6."],
  ["how the batter got out", ball(0, "none", true), "Mehta is caught at slip off Thornton."],
  ["the pitch", ball(0), "Mehta is stranded on the crease, no run."],
])("the template is used when the AI line invents %s", async (_label, delivery, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(templateLine(delivery));
  log.mockRestore();
});

// An extra or a wicket the ball didn't have. The first came back from the AI on the live link.
test.each([
  ["an extra on a ball with none", ball(6), "Thornton's delivery to Mehta results in six runs, a maximum, with Thornton's extra awarded."],
  ["a wide on a ball with none", ball(1), "Thornton strays down for a wide, and Mehta gets 1."],
  ["a no-ball on a ball with none", ball(4), "Thornton oversteps, a no-ball, and Mehta hits 4."],
  ["byes on a ball with none", ball(2), "Two byes as it beats Mehta and runs away."],
  ["the wrong extra", ball(1, "wide"), "Thornton bowls a no-ball, 1 run."],
  ["a wicket on a ball that wasn't one", ball(0), "Thornton strikes, Mehta is out!"],
  ["a dismissal on a ball that wasn't one", ball(0), "Mehta is dismissed by Thornton."],
  ["a batter leaving on a ball that wasn't out", ball(0), "Mehta departs, Thornton celebrates."],
  ["a wicket on a ball that wasn't one, in other words", ball(1), "A wicket for Thornton? No, Mehta takes 1."],
  ["the umpire, whom the ball data never mentions", ball(4), "The umpire signals 4 as Mehta finds the rope."],
])("the template is used when the AI line claims %s", async (_label, delivery, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(templateLine(delivery));
  log.mockRestore();
});

test.each([
  ["a wide on a wide", ball(2, "wide"), "Thornton sends it down the leg side for a wide, 2 runs in all."],
  ["a no-ball on a no-ball", ball(5, "no-ball"), "A no-ball from Thornton, and Mehta cashes in for 5."],
  ["a leg-bye on a leg-bye", ball(1, "leg-bye"), "Mehta scampers a leg-bye off Thornton."],
  ["byes on byes", ball(2, "bye"), "Thornton beats Mehta and they run 2 byes."],
  ["a wicket on a wicket", ball(0, "none", true), "Thornton strikes, Mehta is out!"],
  ["a six out of the ground", ball(6), "Mehta sends Thornton out of the ground for 6!"],
])("an AI line is kept when it claims %s", async (_label, delivery, reply) => {
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(reply);
});

test("the AI is told not to invent conditions, the delivery, the shot, the field or the dismissal", async () => {
  const ai = fakeAi("unused");
  await createCommentator(ai.generate)(four);
  for (const detail of [/weather/, /pitch/, /length/, /shot/, /fielders/, /got out/]) {
    expect(ai.calls[0]!.instruction).toMatch(detail);
  }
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
  const ai = fakeAi("Mehta scores.");
  const commentate = createCommentator(ai.generate, { perMinute: 2, now: () => now });
  await commentate(four);
  await commentate(four);
  expect(await commentate(four)).toBe(templateLine(four));
  expect(ai.calls).toHaveLength(2);
  now += 60_000;
  expect(await commentate(four)).toBe("Mehta scores.");
});

test("a number in words is fine when it matches the runs", async () => {
  const commentate = createCommentator(fakeAi("Mehta sends it away for four.").generate);
  expect(await commentate(four)).toBe("Mehta sends it away for four.");
});

// Three balls nobody watched, as the batch gets them: each with its seq.
const unwatched = [
  { ...ball(1), seq: 11 },
  { ...ball(4), seq: 12 },
  { ...ball(0, "none", true), seq: 13 },
];

test("one AI call writes the lines for a batch of balls, each from that ball's facts only", async () => {
  const ai = fakeAi(JSON.stringify([
    "Mehta takes 1 off Thornton.",
    "Mehta hits Thornton for 4!",
    "Thornton gets Mehta, and he has to go.",
  ]));
  const lines = await createBatchCommentator(ai.generate)(unwatched);

  expect(ai.calls).toHaveLength(1);
  expect(JSON.parse(ai.calls[0]!.input)).toEqual([
    { bowler: "Max Thornton", batter: "Aarav Mehta", runs: 1, result: "a single" },
    { bowler: "Max Thornton", batter: "Aarav Mehta", runs: 4, result: "a FOUR" },
    { bowler: "Max Thornton", batter: "Aarav Mehta", runs: 0, result: "OUT, the batter is dismissed", wicket: true },
  ]);
  expect(lines).toEqual(new Map([
    [11, "Mehta takes 1 off Thornton."],
    [12, "Mehta hits Thornton for 4!"],
    [13, "Thornton gets Mehta, and he has to go."],
  ]));
});

test("a line in the batch that breaks the rules is left out, and only that ball keeps its template", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const ai = fakeAi("```json\n" + JSON.stringify(["Mehta takes 1.", "Mehta hits 4 off the free hit!", "Mehta is out."]) + "\n```");
  const lines = await createBatchCommentator(ai.generate)(unwatched);
  expect([...lines.keys()]).toEqual([11, 13]);
  log.mockRestore();
});

test.each([
  ["is not a list of lines", "Great over!"],
  ["has the wrong number of lines", JSON.stringify(["Mehta takes 1.", "Mehta hits 4."])],
  ["fails", new Error("quota used up")],
])("when the AI's batch reply %s, no ball gets a line, and nothing throws", async (_label, reply) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await createBatchCommentator(fakeAi(reply).generate)(unwatched)).toEqual(new Map());
  warn.mockRestore();
  error.mockRestore();
});

test("without an AI, a batch gets no lines", async () => {
  expect(await createBatchCommentator(null)(unwatched)).toEqual(new Map());
});
