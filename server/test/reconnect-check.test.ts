import { expect, test } from "vitest";
import { checkReconnect } from "../scripts/reconnect-check.js";

test("every missed ball, in order, then the live ones, passes", () => {
  expect(checkReconnect({ lastSeq: 10, missedUpTo: 13, received: [11, 12, 13, 14, 15] })).toEqual({ missed: 3, passed: true });
});

test("a missed ball that never comes, comes twice or out of order fails", () => {
  for (const received of [[11, 13, 14], [11, 12, 12, 13, 14], [11, 13, 12, 14]]) {
    expect(checkReconnect({ lastSeq: 10, missedUpTo: 13, received }).passed).toBe(false);
  }
});

test("a ball the fan already had fails, and so does a run with no live ball after the missed ones", () => {
  expect(checkReconnect({ lastSeq: 10, missedUpTo: 13, received: [10, 11, 12, 13, 14] }).passed).toBe(false);
  expect(checkReconnect({ lastSeq: 10, missedUpTo: 13, received: [11, 12, 13] }).passed).toBe(false);
});
