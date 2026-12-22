import { expect, test } from "vitest";
import { RateLimiter } from "../src/chat/rate-limit.js";

function clock() {
  let now = 1_000_000;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

test("the 6th message within 10 seconds is rejected", () => {
  const time = clock();
  const limiter = new RateLimiter(5, 10_000, time.now);
  for (let i = 0; i < 5; i++) {
    expect(limiter.take(1)).toEqual({ allowed: true });
    time.advance(1000);
  }
  // Messages at 0, 1, 2, 3 and 4 s; now it is 5 s, and the first one leaves the window at 10 s.
  expect(limiter.take(1)).toEqual({ allowed: false, retryAfterMs: 5000 });
});

test("the window slides: a slot frees up 10 seconds after each message", () => {
  const time = clock();
  const limiter = new RateLimiter(5, 10_000, time.now);
  for (let i = 0; i < 5; i++) {
    limiter.take(1);
    time.advance(1000);
  }
  // Messages at 0 to 4 s; it is now 5 s. The first one leaves the window at 10 s.
  time.advance(4_999);
  expect(limiter.take(1).allowed).toBe(false);
  time.advance(1);
  expect(limiter.take(1).allowed).toBe(true);
  expect(limiter.take(1).allowed).toBe(false);
});

test("a rejected message does not count against the fan", () => {
  const time = clock();
  const limiter = new RateLimiter(5, 10_000, time.now);
  for (let i = 0; i < 5; i++) limiter.take(1);
  for (let i = 0; i < 20; i++) limiter.take(1);
  time.advance(10_000);
  for (let i = 0; i < 5; i++) expect(limiter.take(1).allowed).toBe(true);
});

test("each fan has their own limit", () => {
  const limiter = new RateLimiter(5, 10_000, clock().now);
  for (let i = 0; i < 5; i++) limiter.take(1);
  expect(limiter.take(1).allowed).toBe(false);
  expect(limiter.take(2).allowed).toBe(true);
});
