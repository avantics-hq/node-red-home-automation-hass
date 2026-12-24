import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CENTRE, TARGET_RANGE, fractionOf, pointAt, stepWithin, valueAtPoint } from "../../src/dial.ts";
import { formatAge, formatDuration, splitTemperature } from "../../src/format.ts";

describe("dial", () => {
  it("maps the arc's ends and middle back to the range", () => {
    for (const fraction of [0, 0.5, 1]) {
      const [x, y] = pointAt(fraction);
      assert.equal(valueAtPoint(x, y, TARGET_RANGE), TARGET_RANGE.min + (TARGET_RANGE.max - TARGET_RANGE.min) * fraction);
    }
  });

  it("snaps a point in the open gap at the bottom to the nearer end", () => {
    assert.equal(valueAtPoint(CENTRE - 10, CENTRE + 100, TARGET_RANGE), TARGET_RANGE.min);
    assert.equal(valueAtPoint(CENTRE + 10, CENTRE + 100, TARGET_RANGE), TARGET_RANGE.max);
  });

  it("keeps steps within range in half degrees", () => {
    assert.equal(stepWithin(31.8, 0.5, TARGET_RANGE), TARGET_RANGE.max);
    assert.equal(stepWithin(5, -0.5, TARGET_RANGE), TARGET_RANGE.min);
    assert.equal(stepWithin(19.2, 0.5, TARGET_RANGE), 19.5);
    assert.equal(fractionOf(100, TARGET_RANGE), 1);
  });
});

describe("format", () => {
  it("words durations as the UX guide does", () => {
    assert.deepEqual([30, 60, 90, 120].map(formatDuration), ["30 min", "1 h", "1 h 30", "2 h"]);
  });

  it("words report ages and never goes negative for a clock ahead of ours", () => {
    const now = new Date("2026-12-24T10:00:00Z");
    assert.equal(formatAge(new Date("2026-12-24T10:00:20Z"), now), "just now");
    assert.equal(formatAge(new Date("2026-12-24T09:56:00Z"), now), "4 min ago");
    assert.equal(formatAge(new Date("2026-12-24T07:00:00Z"), now), "3 h ago");
  });

  it("rounds a reading before splitting it, so 19.96 shows as 20.0", () => {
    assert.deepEqual(splitTemperature(19.96), { whole: "20", tenths: "0" });
  });
});
