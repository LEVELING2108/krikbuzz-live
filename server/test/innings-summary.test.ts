import { expect, test, vi } from "vitest";
import type { Generate } from "../src/ai/generate.js";
import type { Ball } from "../src/matches/balls.js";
import { builtSummary, createSummarizer, summaryFacts } from "../src/summary/summary.js";

type Delivery = Pick<Ball, "innings" | "batter" | "bowler" | "runs" | "extraType" | "wicket">;
const match = { teamA: "India", teamB: "Australia" };
const ball = (innings: number, batter: string, bowler: string, runs: number, wicket = false): Delivery =>
  ({ innings, batter, bowler, runs, extraType: "none", wicket });

// Innings 3 and 4 of the endless demo are its second match: India bat first, Australia chase.
// India 15/1: Aarav 4, 6, 1 (11 off 3), Bilal out for 0, Chetan 4.
const india = [
  ball(3, "Aarav", "Xavier", 4), ball(3, "Aarav", "Xavier", 6), ball(3, "Aarav", "Xavier", 1),
  ball(3, "Bilal", "Yusuf", 0, true), ball(3, "Chetan", "Yusuf", 4),
];
// Australia 16/0 to win: Dan 6, 4, 6.
const australia = [ball(4, "Dan", "Ravi", 6), ball(4, "Dan", "Ravi", 4), ball(4, "Dan", "Sunil", 6)];

test("a first innings is summed up from its own balls, with three highlights", () => {
  // Balls from the match before and from the chase are left out.
  const facts = summaryFacts(match, [ball(2, "Old", "Older", 6), ...india, ...australia], 3);
  expect(facts.innings).toMatchObject({ battingTeam: "India", runs: 15, wickets: 1 });
  expect(facts.result).toBeUndefined();

  expect(builtSummary(facts)).toEqual({
    summary: "India made 15/1 in 0.5 overs, setting Australia 16 to win.",
    highlights: [
      "Aarav top-scored with 11 off 3 balls.",
      "Yusuf took 1 wicket for 4 runs in 0.2 overs.",
      "2 fours and 1 six, with 0 extras.",
    ],
  });
});

test("a chase is summed up with the result", () => {
  const facts = summaryFacts(match, [...india, ...australia], 4);
  expect(facts.innings).toMatchObject({ battingTeam: "Australia", runs: 16, wickets: 0 });
  expect(facts.result).toBe("Australia won by 10 wickets");

  expect(builtSummary(facts)).toEqual({
    summary: "Australia won by 10 wickets, making 16/0 in 0.3 overs.",
    highlights: [
      "Dan top-scored with 16 off 3 balls.",
      "Sunil was the tightest bowler, 6 runs in 0.1 overs.",
      "1 four and 2 sixes, with 0 extras.",
    ],
  });
});

// The score is the chasing side's, so it must never read as the winner's when the chase fell short.
test.each([
  ["lost", 6, "India won by 9 runs. Australia made 6/0 in 10.0 overs."],
  ["tied", 15, "Match tied. Australia made 15/0 in 10.0 overs."],
])("a chase that is %s says which side made the score", (_label, runs, summary) => {
  const chase = Array.from({ length: 60 }, (_, i) => ball(4, "Dan", "Ravi", i < runs ? 1 : 0));
  expect(builtSummary(summaryFacts(match, [...india, ...chase], 4)).summary).toBe(summary);
});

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

const indiaFacts = () => summaryFacts(match, india, 3);
const good = {
  summary: "India posted 15/1, leaving Australia 16 to get.",
  highlights: ["Aarav led the way with 11 off 3 balls.", "Yusuf struck once for 4 runs.", "Chetan finished with a 4."],
};

test("the AI's summary is used when it keeps to the facts, which it is given as data", async () => {
  const ai = fakeAi("```json\n" + JSON.stringify(good) + "\n```");
  expect(await createSummarizer(ai.generate)(indiaFacts())).toEqual(good);
  expect(JSON.parse(ai.calls[0]!.input)).toEqual(JSON.parse(JSON.stringify(indiaFacts())));
  expect(ai.calls[0]!.instruction).toMatch(/only/i);
  expect(ai.calls[0]!.instruction).toMatch(/3 highlights/);
});

test.each([
  ["a number that is not in the facts", { ...good, summary: "India posted 150/1." }],
  ["two highlights", { ...good, highlights: good.highlights.slice(0, 2) }],
  ["four highlights", { ...good, highlights: [...good.highlights, "And more."] }],
  ["a player who is not in the facts", { ...good, highlights: ["Rohan Desai starred.", ...good.highlights.slice(1)] }],
  ["an empty highlight", { ...good, highlights: ["", ...good.highlights.slice(1)] }],
  ["a summary far too long", { ...good, summary: "India ".repeat(60) }],
])("the built summary is used when the AI's has %s", async (_label, reply) => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createSummarizer(fakeAi(JSON.stringify(reply)).generate)(indiaFacts())).toEqual(builtSummary(indiaFacts()));
  log.mockRestore();
});

test.each([
  ["is not JSON", "India did well."],
  ["fails", new Error("down")],
  ["refuses", "refused" as const],
])("the built summary is used when the AI %s", async (_label, reply) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(await createSummarizer(fakeAi(reply).generate)(indiaFacts())).toEqual(builtSummary(indiaFacts()));
  log.mockRestore();
  warn.mockRestore();
});

test("without an AI, or with one too slow, the built summary is used", async () => {
  expect(await createSummarizer(null)(indiaFacts())).toEqual(builtSummary(indiaFacts()));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await createSummarizer(fakeAi("hang").generate, { timeoutMs: 20 })(indiaFacts())).toEqual(builtSummary(indiaFacts()));
  log.mockRestore();
});
