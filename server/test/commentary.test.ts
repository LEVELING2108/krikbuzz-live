import { expect, test, vi } from "vitest";
import { checkedLine, createBatchCommentator, createCommentator, templateLine } from "../src/ai/commentary.js";
import type { Generate } from "../src/ai/generate.js";
import type { Ball } from "../src/matches/balls.js";

const ball = (runs: number, extraType: Ball["extraType"] = "none", wicket = false) => ({
  batter: "Aarav Mehta",
  bowler: "Max Thornton",
  runs,
  extraType,
  wicket,
  seq: 0,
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

// Every result a ball can have in the simulator, and a few more.
const EVERY_RESULT = [
  ball(0), ball(1), ball(2), ball(3), ball(4), ball(6), ball(0, "none", true),
  ball(1, "wide"), ball(5, "wide"), ball(1, "no-ball"), ball(5, "no-ball"), ball(7, "no-ball"),
  ball(1, "bye"), ball(2, "bye"), ball(1, "leg-bye"), ball(4, "leg-bye"),
];

test.each(EVERY_RESULT)("%o reads differently from one ball to the next, and the same each time it is asked", (delivery) => {
  for (let seq = 1; seq <= 20; seq++) {
    const line = templateLine({ ...delivery, seq });
    expect(line).not.toBe(templateLine({ ...delivery, seq: seq + 1 }));
    expect(line).toBe(templateLine({ ...delivery, seq }));
  }
});

test("the commonest results, a dot ball and a single, have at least five wordings each", () => {
  for (const runs of [0, 1]) {
    const lines = Array.from({ length: 30 }, (_, seq) => templateLine({ ...ball(runs), seq }));
    expect(new Set(lines).size).toBeGreaterThanOrEqual(5);
  }
});

// The built lines are held to the AI's own rules. A no-ball that was hit is the exception: it says
// what came off the bat, one less than the ball's runs, which the AI may not work out for itself.
test.each(EVERY_RESULT.filter((b) => !(b.extraType === "no-ball" && b.runs > 1)))(
  "every built line for %o passes the checks an AI line must pass",
  (delivery) => {
    for (let seq = 0; seq < 20; seq++) {
      const line = templateLine({ ...delivery, seq });
      expect(checkedLine(line, delivery)).toBe(line);
    }
  },
);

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

const four = { ...ball(4), matchId: "demo", innings: 1, over: 3, ball: 2 };

test("the AI line is used when it is a single line built from the facts", async () => {
  const ai = fakeAi('  "Thornton to Mehta, and that races away for 4!"\n');
  const commentate = createCommentator(ai.generate);
  expect(await commentate(four)).toBe("Thornton to Mehta, and that races away for 4!");
});

// Each fact goes to the AI once: given the runs and the result, it wrote "2 runs, 2 runs".
test.each([
  [ball(4), { result: "a FOUR" }],
  [ball(0), { result: "no run" }],
  [ball(2), { result: "2 runs" }],
  [ball(0, "none", true), { result: "OUT, the batter is dismissed" }],
  [ball(2, "wide"), { result: "a wide, 2 runs in all" }],
  [ball(2, "leg-bye"), { result: "2 leg-byes" }],
])("the AI is given only what happened on %o, once, and how to start", async (delivery, facts) => {
  const ai = fakeAi("Mehta scores.");
  await createCommentator(ai.generate)(delivery);
  expect(JSON.parse(ai.calls[0]!.input)).toEqual({
    bowler: "Max Thornton", batter: "Aarav Mehta", ...facts, start: expect.any(String),
  });
  expect(ai.calls[0]!.instruction).toMatch(/only/i);
});

const requestFor = async (delivery: ReturnType<typeof ball>) => {
  const ai = fakeAi("Mehta scores.");
  await createCommentator(ai.generate)(delivery);
  const { instruction, input } = ai.calls[0]!;
  const examples = [...instruction.matchAll(/^- (.+)$/gm)].map((match) => match[1]!);
  return { start: JSON.parse(input).start as string, examples };
};

// Told to begin "with the bowler's name", the model wrote those very words. So it is given the
// words to begin with, which are right even when it repeats them.
test.each(EVERY_RESULT)("the AI is given real words to begin with for %o, different from one ball to the next", async (delivery) => {
  let previous = "";
  for (let seq = 0; seq < 6; seq++) {
    const { start } = await requestFor({ ...delivery, seq });
    expect(start === delivery.batter || start === delivery.bowler || /^[A-Z][\w -]*!$/.test(start)).toBe(true);
    // With a player named, as every line must, the words themselves break no rule.
    expect(checkedLine(`${start} Mehta`, delivery)).toBe(`${start} Mehta`);
    expect(start).not.toBe(previous);
    previous = start;
  }
});

test.each(EVERY_RESULT)("the examples for %o fit the ball, and can't be copied whole", async (delivery) => {
  for (let seq = 0; seq < 6; seq++) {
    const { start, examples } = await requestFor({ ...delivery, seq });
    expect(examples.length).toBeGreaterThanOrEqual(1);
    for (const example of examples) {
      expect(checkedLine(example, delivery)).toBe(example);
      expect(example.startsWith(start)).toBe(false);
    }
  }
});

test("every example for a batch would pass the checks itself", async () => {
  const batch = fakeAi("[]");
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  await createBatchCommentator(batch.generate)(unwatched);
  log.mockRestore();
  const byResult = new Map([["no run", ball(0)], ["a single", ball(1)], ["2 runs", ball(2)], ["a FOUR", ball(4)],
    ["a SIX", ball(6)], ["OUT", ball(0, "none", true)], ["a wide", ball(1, "wide")]]);
  const examples = [...batch.calls[0]!.instruction.matchAll(/^- (.+?): (.+)$/gm)];
  expect(examples.map((example) => example[1])).toEqual([...byResult.keys()]);
  for (const [, result, text] of examples) {
    const line = text!.replace("BOWLER", "Thornton").replace("BATTER", "Mehta");
    expect(checkedLine(line, byResult.get(result!)!)).toBe(line);
  }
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
  ["a shot, in a word seen on the live link", ball(1), "Mehta glides the ball away for a single."],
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
  ["a boundary on a ball that wasn't one", ball(3), "Mehta takes 3 off Thornton, a boundary to the field."],
  ["a maximum on a four", ball(4), "What a maximum, Mehta takes on Thornton!"],
  ["a single on a dot ball", ball(0), "Mehta takes a single off Thornton."],
])("the template is used when the AI line claims %s", async (_label, delivery, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(templateLine(delivery));
  log.mockRestore();
});

test.each([
  ["a wide on a wide", ball(2, "wide"), "Thornton strays for a wide, 2 runs in all."],
  ["a no-ball on a no-ball", ball(5, "no-ball"), "A no-ball from Thornton, and Mehta cashes in for 5."],
  ["a leg-bye on a leg-bye", ball(1, "leg-bye"), "Mehta scampers a leg-bye off Thornton."],
  ["byes on byes", ball(2, "bye"), "Thornton beats Mehta and they run 2 byes."],
  ["a wicket on a wicket", ball(0, "none", true), "Thornton strikes, Mehta is out!"],
  ["a six out of the ground", ball(6), "Mehta sends Thornton out of the ground for 6!"],
])("an AI line is kept when it claims %s", async (_label, delivery, reply) => {
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(reply);
});

// Correct but clumsy or flat, and about three in four live lines read like this before.
test.each([
  ["the flat 'bowls to' opening", ball(0), "Max Thornton bowls to Aarav Mehta for no run."],
  ["the same opening in other words", ball(1), "Thornton delivers the ball to Mehta, who takes a single."],
  ["'resulting in'", ball(6), "Thornton is taken on by Mehta, resulting in a SIX."],
  ["the runs twice", ball(2), "Mehta takes 2 runs off Thornton, 2 runs."],
  ["the runs twice, in digits and words", ball(6), "Six! Mehta hits Thornton for 6."],
  ["a single and its run", ball(1), "Mehta takes a single off Thornton for 1 run."],
  ["a single run", ball(1), "Mehta gets 1 single run off Thornton."],
  ["zero runs", ball(0, "none", true), "Mehta is dismissed by Thornton, zero runs scored."],
  ["the facts' own brackets", ball(0), "Thornton keeps Mehta quiet (a dot ball)."],
  ["our instruction read aloud", ball(1), "With the bowler's name, Max Thornton, Aarav Mehta sneaks a single."],
  ["our instruction read aloud, another way", ball(1), "With the result itself, Mehta sneaks a single off Thornton."],
  ["an example's placeholder", ball(4), "FOUR! BATTER takes on Thornton."],
])("the template is used when the AI line has %s", async (_label, delivery, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(templateLine(delivery));
  log.mockRestore();
});

test.each([
  [ball(0), "Dot ball! Thornton gives Mehta nothing."],
  [ball(1), "Mehta sneaks a single off Thornton."],
  [ball(4), "FOUR! Mehta takes on Thornton and wins."],
  [ball(6), "Massive from Mehta, Thornton goes the distance for SIX!"],
  [ball(0, "none", true), "Gone! Thornton gets the big wicket of Mehta."],
])("a lively AI line for %o is kept", async (delivery, reply) => {
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(reply);
});

// The small live model writes the name of the "start" field before the words in it.
test.each([
  [ball(1), "Start Thornton gives Mehta a single.", "Thornton gives Mehta a single."],
  [ball(1), "Start, a single for Mehta off Thornton.", "A single for Mehta off Thornton."],
  [ball(2), 'Start: "Mehta" scores 2 runs off Thornton.', "Mehta scores 2 runs off Thornton."],
  [ball(4), "Start Thornton concedes a FOUR to Mehta!", "Thornton concedes a FOUR to Mehta!"],
])("the label is taken off the AI line for %o: %j", async (delivery, reply, line) => {
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(line);
});

test.each([
  ["that it was the batter's first run", ball(1), "Mehta gets off the mark with a single off Thornton."],
  ["where the ball went", ball(5, "no-ball"), "A gift for Mehta, five runs down the track."],
  ["how the bowler has been bowling", ball(0), "Thornton keeps Mehta quiet in a tight spell."],
  ["how old the batter is", ball(0), "A quiet dot ball from the young batsman, Mehta."],
  ["the batter was bowling", ball(1, "bye"), "Mehta gets a bye off his own bowling."],
  ["the bowler scored off the batter", ball(1), "Max Thornton gets away with a single off Aarav Mehta."],
  ["the bowler scored off the batter, by surname", ball(4), "Thornton takes FOUR off Mehta!"],
  ["the batter gave runs away", ball(2), "Mehta concedes 2 to Thornton."],
])("the template is used when the AI line says %s", async (_label, delivery, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createCommentator(fakeAi(reply).generate)(delivery)).toBe(templateLine(delivery));
  log.mockRestore();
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
    { bowler: "Max Thornton", batter: "Aarav Mehta", result: "a single", start: expect.any(String) },
    { bowler: "Max Thornton", batter: "Aarav Mehta", result: "a FOUR", start: expect.any(String) },
    { bowler: "Max Thornton", batter: "Aarav Mehta", result: "OUT, the batter is dismissed", start: expect.any(String) },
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
  ["has the wrong number of lines every time", JSON.stringify(Array(9).fill("Mehta takes 1."))],
  ["fails", new Error("quota used up")],
])("when the AI's batch reply %s, no ball gets a line, and nothing throws", async (_label, reply) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await createBatchCommentator(fakeAi(reply).generate)(unwatched)).toEqual(new Map());
  warn.mockRestore();
  error.mockRestore();
});

/** A stand-in AI that gives each batch call the next reply, and records how many balls it was sent. */
function batchAi(replies: (string | Error)[]) {
  const sizes: number[] = [];
  const generate: Generate = async ({ input }) => {
    sizes.push(JSON.parse(input).length);
    const reply = replies[sizes.length - 1];
    if (reply === undefined) throw new Error("asked too often");
    if (reply instanceof Error) throw reply;
    return { text: reply };
  };
  return { generate, sizes };
}

const linesFor = (count: number) => JSON.stringify(Array(count).fill("Mehta takes on Thornton."));
const five = [21, 22, 23, 24, 25].map((seq) => ({ ...ball(1), seq }));

// On the live link, about 1 innings in 6 came back with the wrong number of lines and lost them all.
test.each([
  ["the wrong number of lines", linesFor(4)],
  ["something that is not a list", "Great over!"],
])("a batch that comes back as %s is asked for again in two halves", async (_label, bad) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const ai = batchAi([bad, linesFor(3), linesFor(2)]);
  const lines = await createBatchCommentator(ai.generate)(five);
  expect(ai.sizes).toEqual([5, 3, 2]);
  expect([...lines.keys()]).toEqual([21, 22, 23, 24, 25]);
  log.mockRestore();
});

test.each([
  ["comes back wrong again", linesFor(9)],
  ["fails", new Error("quota used up")],
])("when one half %s, only its balls keep the template, and it is not asked for again", async (_label, bad) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const ai = batchAi([linesFor(4), bad, linesFor(2)]);
  const lines = await createBatchCommentator(ai.generate)(five);
  expect(ai.sizes).toEqual([5, 3, 2]);
  expect([...lines.keys()]).toEqual([24, 25]);
  warn.mockRestore();
  error.mockRestore();
});

test("a batch that fails outright is not asked for again: every provider has already been tried", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const ai = batchAi([new Error("quota used up")]);
  expect(await createBatchCommentator(ai.generate)(five)).toEqual(new Map());
  expect(ai.sizes).toEqual([5]);
  error.mockRestore();
});

test("without an AI, a batch gets no lines", async () => {
  expect(await createBatchCommentator(null)(unwatched)).toEqual(new Map());
});

// Lines the small model wrote on the live link.
const facing = { seq: 1, batter: "Aarav Mehta", bowler: "Hugo Lane", runs: 0, extraType: "none", wicket: false } as const;

test.each(["Dot ball!", "Nothing doing!", "Tight stuff, and nothing comes of it."])(
  "a line that names neither player is rejected: %s",
  (line) => expect(checkedLine(line, facing)).toBeNull(),
);

test.each(["Dot ball! Hugo Lane wins the battle.", "Nothing doing for Mehta."])(
  "a line that names one of the players, even by surname, is kept: %s",
  (line) => expect(checkedLine(line, facing)).toBe(line),
);

test.each(["leg side", "leg-side", "off side"])("a line that says where the ball went is rejected: %s", (side) => {
  expect(checkedLine(`Aarav Mehta gets nothing from Hugo Lane's ${side} offering.`, facing)).toBeNull();
});
