import { expect, test } from "vitest";
import { scoreboard } from "../src/matches/scoreboard.js";

/** Reads scorebook notation: "4" runs, "W" wicket, "1wd", "5nb", "2b", "1lb". */
function balls(notation: string) {
  const extras = { wd: "wide", nb: "no-ball", b: "bye", lb: "leg-bye", "": "none" } as const;
  return notation.split(" ").filter(Boolean).map((mark) => {
    if (mark === "W") return { runs: 0, extraType: "none" as const, wicket: true };
    const [, runs, extra] = /^(\d)(wd|nb|b|lb|)$/.exec(mark)!;
    return { runs: Number(runs), extraType: extras[extra as keyof typeof extras], wicket: false };
  });
}

test("runs include every extra, and wickets are counted", () => {
  // 4 + 1 + 0 + 5 + 2 + 1 = 13
  expect(scoreboard(balls("4 1wd W 5nb 2b 1lb"))).toMatchObject({ runs: 13, wickets: 1 });
});

test.each([
  ["", "0.0"],
  ["1wd 1nb", "0.0"],
  ["0 0 0 0 0", "0.5"],
  ["0 0 0 0 0 1wd", "0.5"],
  ["0 0 1wd 0 5nb 0 0 W", "1.0"],
  ["1 1b 1lb W 4 6 2", "1.1"],
])("overs count legal balls only: %s is %s", (notation, overs) => {
  expect(scoreboard(balls(notation)).overs).toBe(overs);
});

test.each([
  ["", 0],
  ["1wd", 0], // No legal ball yet, so there is no rate to show.
  ["4 4 4 0 0 0", 12], // 12 runs in 1 over
  ["6 6 0 0 0 0 0 0 0", 8], // 12 runs in 9 balls: 1.5 overs, not 1.3
  ["4 4 1wd 1 0 0 0 0", 8.57], // 10 runs in 7 balls
])("run rate is runs per six legal balls: %s is %s", (notation, runRate) => {
  expect(scoreboard(balls(notation)).runRate).toBe(runRate);
});
