import { expect, test } from "vitest";
import { pointsFor } from "../src/predictions/scoring.js";

// Worked by hand from the brief: 10 for the right bucket, 3 for the next one, which is a
// neighbouring bucket on either side. Nothing for two buckets off.
test.each([
  [0, "0-5", 10], [0, "6-10", 3], [0, "11+", 0],
  [5, "0-5", 10], [5, "6-10", 3], [5, "11+", 0],
  [6, "0-5", 3], [6, "6-10", 10], [6, "11+", 3],
  [8, "0-5", 3], [8, "6-10", 10], [8, "11+", 3],
  [10, "0-5", 3], [10, "6-10", 10], [10, "11+", 3],
  [11, "0-5", 0], [11, "6-10", 3], [11, "11+", 10],
  [36, "0-5", 0], [36, "6-10", 3], [36, "11+", 10],
] as const)("an over of %i runs scores a %s prediction %i points", (runs, bucket, points) => {
  expect(pointsFor(bucket, runs)).toBe(points);
});
