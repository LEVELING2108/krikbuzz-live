import { expect, test } from "vitest";
import { announcement, badge, feedItems, matchView, overLabel, recentBalls } from "../src/match";
import { ball, balls } from "./balls";

const teams = { teamA: "India", teamB: "Australia" };

// India's first over: 1, wide, 4, W, 0, 6, 1 = 13 runs from 6 legal balls; then 2 off the first of over 2.
const firstOver = balls(1, [1, "wd", 4, "W", 0, 6, 1, 2]);

test("the scoreboard counts legal balls only, and works out the run rate", () => {
  const view = matchView(teams, firstOver);
  expect(view).toMatchObject({
    label: "1st innings",
    battingTeam: "India",
    score: "15/1",
    overs: "1.1 / 10 ov",
    runRate: "RR 12.86", // 15 runs off 7 legal balls is 12.857 an over.
    situation: "India bat first · Australia bowl",
    batter: "Aarav Mehta",
    bowler: "Max Thornton",
  });
  expect(view.thisOver.map(badge)).toEqual([{ text: "2", kind: "dot", spoken: "2 runs" }]);
});

test("ball badges show the outcome in words as well as colour", () => {
  expect(firstOver.slice(0, 7).map((b) => badge(b).text)).toEqual(["1", "Wd", "4", "W", "0", "6", "1"]);
  expect(badge(firstOver[1]!)).toEqual({ text: "Wd", kind: "extra", spoken: "Wide, 1 run" });
  expect(badge(firstOver[2]!)).toEqual({ text: "4", kind: "four", spoken: "Four" });
  expect(badge(firstOver[3]!)).toEqual({ text: "W", kind: "wicket", spoken: "Wicket" });
  expect(badge(firstOver[4]!)).toEqual({ text: "0", kind: "dot", spoken: "No run" });
  expect(badge(firstOver[5]!)).toEqual({ text: "6", kind: "six", spoken: "Six" });
  expect(badge(ball(1, 1, 1, 1, "leg-bye")).text).toBe("Lb");
});

test("a wide keeps the number of the legal ball still to come", () => {
  expect(firstOver.slice(0, 3).map(overLabel)).toEqual(["0.1", "0.2", "0.2"]);
  expect(overLabel(firstOver[7]!)).toBe("1.1");
});

test("the feed is newest first, with an end-of-over row and the innings it began with", () => {
  const items = feedItems(teams, firstOver);
  expect(items.map((item) => (item.kind === "ball" ? item.ball.seq : `${item.kind}: ${"text" in item ? item.text : ""}`)))
    .toEqual([
      firstOver[7]!.seq,
      "over: End of over 1 · 13 runs",
      ...firstOver.slice(0, 7).map((b) => b.seq).reverse(),
      "innings: India innings",
    ]);
});

// India all out for 6 in 1.5 overs (a six, then ten wickets), so Australia need 7.
const india = balls(1, [6, "W", "W", "W", "W", "W", "W", "W", "W", "W", "W"]);

test("between innings the scoreboard says what the chase needs", () => {
  expect(matchView(teams, india)).toMatchObject({
    label: "Innings break", battingTeam: "India", score: "6/10", overs: "1.5 / 10 ov", situation: "Australia need 7 to win",
  });
});

test("in the chase the scoreboard shows the target and what is still needed", () => {
  const chase = balls(2, [4]);
  expect(matchView(teams, [...india, ...chase])).toMatchObject({
    label: "2nd innings", battingTeam: "Australia", score: "4/0", overs: "0.1 / 10 ov",
    situation: "Target 7 · Need 3 off 59",
  });
  const items = feedItems(teams, [...india, ...chase]);
  expect(items.slice(0, 4).map((item) => item.kind)).toEqual(["ball", "innings", "break", "ball"]);
  expect(items[2]).toMatchObject({ kind: "break", title: "India innings · 6/10", text: "Australia need 7 to win" });
});

test("once the chase is won the match is over, and the result tops the feed until the next match", () => {
  const won = [...india, ...balls(2, [4, 3])];
  expect(matchView(teams, won)).toMatchObject({
    label: "Match over", battingTeam: "Australia", score: "7/0", situation: "Australia won by 10 wickets", over: true,
  });
  expect(feedItems(teams, won)[0]).toEqual({
    kind: "result", key: expect.any(String), text: "Australia won by 10 wickets", detail: "India 6/10 · Australia 7/0",
  });

  // The next match has begun: its first ball is on top, then where it started, then the last result.
  const next = [...won, ...balls(3, [1])];
  expect(matchView(teams, next)).toMatchObject({ label: "1st innings", battingTeam: "India", score: "1/0" });
  expect(feedItems(teams, next).slice(0, 3).map((item) => item.kind)).toEqual(["ball", "innings", "result"]);
});

test("an innings summary sits just below its innings break or result", () => {
  const summary = (innings: number) => ({ innings, summary: `Summary ${innings}.`, highlights: ["One.", "Two.", "Three."] });
  const won = [...india, ...balls(2, [4, 3])];
  const items = feedItems(teams, [...won, ...balls(3, [1])], [summary(1), summary(2)]);
  expect(items.map((item) => item.kind)).toEqual(expect.arrayContaining(["summary"]));
  const at = (kind: string, innings: number) => items.findIndex((item) => item.key === `${kind}-${innings}`);
  expect(at("summary", 2)).toBe(at("result", 2) + 1);
  expect(at("summary", 1)).toBe(at("break", 1) + 1);
  expect(items[at("summary", 2)]).toEqual({
    kind: "summary", key: "summary-2", title: "Australia innings summary",
    summary: "Summary 2.", highlights: ["One.", "Two.", "Three."],
  });
  // A summary whose innings is not in the feed is left out.
  expect(feedItems(teams, balls(3, [1]), [summary(1)]).some((item) => item.kind === "summary")).toBe(false);
});

test("before the first ball there is nothing to count", () => {
  expect(matchView(teams, [])).toMatchObject({
    label: "1st innings", battingTeam: "India", score: "0/0", overs: "0.0 / 10 ov", runRate: "RR 0.00",
    situation: "India bat first · Australia bowl", batter: null, bowler: null, thisOver: [],
  });
  expect(feedItems(teams, [])).toEqual([]);
});

test("screen readers hear fours, sixes, wickets and the end of each over, with the score; not every ball", () => {
  const upTo = (index: number) => announcement(teams, firstOver.slice(0, index + 1));
  expect(upTo(0)).toBeNull(); // a single
  expect(upTo(1)).toBeNull(); // a wide
  expect(upTo(2)).toBe("Four, 0.2. India 6 for 0.");
  expect(upTo(3)).toBe("Wicket! 0.3, Max Thornton to Aarav Mehta. India 6 for 1.");
  expect(upTo(4)).toBeNull(); // no run
  expect(upTo(5)).toBe("Six, 0.5. India 12 for 1.");
  expect(upTo(6)).toBe("End of over 1: 13 runs. India 13 for 1.");
  expect(announcement(teams, [])).toBeNull();
});

test("screen readers hear the innings break and the result", () => {
  expect(announcement(teams, india)).toBe(
    "Wicket! 1.5, Max Thornton to Aarav Mehta. India 6 all out. Innings break: Australia need 7 to win.",
  );
  expect(announcement(teams, [...india, ...balls(2, [4, 3])])).toBe("Australia 7 for 0. Australia won by 10 wickets.");
});

test("only the match being played and the one before it are kept", () => {
  const older = [...balls(1, [1, 2]), ...balls(2, [3])];
  const previous = [...balls(3, [4, 0]), ...balls(4, [6])];
  const firstInnings = balls(5, [1]);
  expect(recentBalls([...older, ...previous, ...firstInnings])).toEqual([...previous, ...firstInnings]);

  const secondInnings = balls(6, [2]);
  expect(recentBalls([...older, ...previous, ...firstInnings, ...secondInnings]))
    .toEqual([...previous, ...firstInnings, ...secondInnings]);
  expect(recentBalls([...previous, ...firstInnings])).toEqual([...previous, ...firstInnings]);
  expect(recentBalls([])).toEqual([]);
});
