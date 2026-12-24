import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HassEntity } from "../../src/hass.ts";
import { DAYS, changes, localNow, readWeek, stepAt, type Step } from "../../src/schedule.ts";

// The receiver's Thursday as node 8.2 published it on 2026-12-24: six transitions, two repeats.
const THURSDAY = [
  { from: "00:00", off: true, setpointC: null }, { from: "06:30", off: false, setpointC: 20 }, { from: "08:30", off: true, setpointC: null },
  { from: "12:00", off: true, setpointC: null }, { from: "14:00", off: true, setpointC: null }, { from: "16:30", off: false, setpointC: 20 },
  { from: "22:00", off: true, setpointC: null },
];

const entity = (state: string, days: unknown): HassEntity =>
  ({ entity_id: "sensor.house_heating_schedule", state, attributes: { source: "receiver", days }, last_changed: "", last_updated: "" });
const week = (steps: unknown = THURSDAY) => DAYS.map((day) => ({ day, steps }));

describe("readWeek", () => {
  it("reads the node's week, Monday first, with when it was read", () => {
    const read = readWeek(entity("2026-12-24T15:45:39+00:00", week()));
    assert.ok(read.kind === "week");
    assert.equal(read.readAt?.toISOString(), "2026-12-24T15:45:39.000Z");
    assert.deepEqual(read.days.thursday.slice(0, 2), [{ minute: 0, off: true, setpointC: null }, { minute: 390, off: false, setpointC: 20 }]);
  });

  it("is unread until the node has every day, and the entity's sentinels are not a week", () => {
    assert.equal(readWeek(undefined).kind, "unread");
    assert.equal(readWeek(entity("unknown", undefined)).kind, "unread");
    assert.equal(readWeek(entity("unavailable", week())).kind, "unread");
  });

  it("refuses a week out of the documented shape rather than drawing part of it", () => {
    const at = "2026-12-24T15:45:39+00:00";
    assert.equal(readWeek(entity(at, week().slice(1))).kind, "invalid");
    assert.equal(readWeek(entity(at, [...week().slice(1), week()[0]])).kind, "invalid");
    assert.equal(readWeek(entity(at, week([{ from: "06:30", off: false, setpointC: 20 }]))).kind, "invalid");
    assert.equal(readWeek(entity(at, week([{ from: "00:00", off: true, setpointC: null }, { from: "25:00", off: true, setpointC: null }]))).kind, "invalid");
    assert.equal(readWeek(entity(at, week([{ from: "00:00", off: true, setpointC: null }, { from: "00:00", off: false, setpointC: 20 }]))).kind, "invalid");
    assert.equal(readWeek(entity(at, week([{ from: "00:00", off: "no", setpointC: null }]))).kind, "invalid");
  });
});

describe("laying out a day", () => {
  const read = readWeek(entity("2026-12-24T15:45:39+00:00", week()));
  const steps: readonly Step[] = read.kind === "week" ? read.days.thursday : [];

  it("drops the receiver's repeated transitions, which change nothing", () => {
    assert.deepEqual(changes(steps).map((s) => s.minute), [0, 390, 510, 990, 1320]);
  });

  it("finds the step in force at a minute, including at a change and before the first", () => {
    const day = changes(steps);
    assert.equal(stepAt(day, 0), 0);
    assert.equal(stepAt(day, 389), 0);
    assert.equal(stepAt(day, 390), 1);
    assert.equal(stepAt(day, 800), 2);
    assert.equal(stepAt(day, 1439), 4);
  });
});

describe("localNow", () => {
  it("takes the day and minute in the receiver's time zone, not the browser's", () => {
    const now = new Date("2026-12-24T23:30:00Z");
    assert.deepEqual(localNow(now, "Europe/London"), { day: "thursday", minute: 1410 });
    assert.deepEqual(localNow(now, "Europe/Paris"), { day: "friday", minute: 30 });
    assert.deepEqual(localNow(new Date("2026-07-01T12:00:00Z"), "Europe/London"), { day: "wednesday", minute: 780 });
  });
});
