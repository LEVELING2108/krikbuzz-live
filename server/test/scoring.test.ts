import { expect, test } from "vitest";
import { pointsFor } from "../src/predictions/scoring.js";

// Worked by hand from the brief: 10 for the right bucket, 3 for the next one up.
test.each([
  [0, "0-5", 10], [0, "6-10", 3], [0, "11+", 0],
  [5, "0-5", 10], [5, "6-10", 3], [5, "11+", 0],
  [6, "0-5", 0], [6, "6-10", 10], [6, "11+", 3],
  [10, "0-5", 0], [10, "6-10", 10], [10, "11+", 3],
  [11, "0-5", 0], [11, "6-10", 0], [11, "11+", 10],
  [36, "0-5", 0], [36, "6-10", 0], [36, "11+", 10],
] as const)("an over of %i runs scores a %s prediction %i points", (runs, bucket, points) => {
  expect(pointsFor(bucket, runs)).toBe(points);
});
