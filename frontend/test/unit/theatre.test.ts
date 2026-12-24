import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChannelInfo, HassEntity } from "../../src/hass.ts";
import {
  activityFor, activityLabel, activityMap, choiceOf, healthOf, mismatches, phaseOf, progressOf, readTheatre, sourceBlocked,
  sourceForScreen, statusOf, targetOf, type TheatreView,
} from "../../src/theatre/view.ts";

const SCREENS = [
  { name: "Off", icon: "off", activity: "off" },
  { name: "TV", icon: "tv", sources: { Shield: "tv_shield", PS5: "tv_ps5" } },
  { name: "Projector", icon: "projector", sources: { Shield: "projector_shield", PS5: "projector_ps5" } },
];
const map = activityMap(SCREENS);
const OPTIONS = ["off", "tv_shield", "tv_ps5", "projector_shield", "projector_ps5"];
const ROLES = ["activity", "current", "phase", "availability", "failure", "display_health", "avr_health", "source_health", "lighting_health", "backlighting_health"] as const;

const info: ChannelInfo = {
  entry_id: "e", title: "Lounge Theatre Controller", device_id: "d", channel: "theatre", base_topic: null,
  entities: Object.fromEntries(ROLES.map((r) => [r, `x.lounge_theatre_${r}`])),
};

type Value = string | [string, Record<string, unknown>];
function read(values: Partial<Record<(typeof ROLES)[number], Value>>): TheatreView {
  const all: Partial<Record<(typeof ROLES)[number], Value>> = {
    activity: ["tv_shield", { options: OPTIONS }], current: "tv_shield", availability: "available", failure: "",
    phase: ["ready", { startedAt: "2026-12-24T14:09:06.002Z", completedAt: "2026-12-24T14:09:35.070Z", degraded: [] }],
    display_health: "ready", avr_health: "ready", source_health: "ready", lighting_health: "ready", backlighting_health: "ready",
    ...values,
  };
  const states = Object.fromEntries(Object.entries(all).map(([role, value]): [string, HassEntity] => {
    const [state, attributes] = Array.isArray(value) ? value : [value, {}];
    return [`x.lounge_theatre_${role}`, { entity_id: `x.lounge_theatre_${role}`, state, attributes, last_changed: "", last_updated: "" }];
  }));
  return readTheatre(info, states);
}

const clock = (d: Date) => d.toISOString().slice(11, 16);
const status = (view: TheatreView) => { const s = statusOf(view, map, { clock, failure: null }); return `${s.lead}${s.rest}`; };

describe("the card's activity configuration", () => {
  it("places each activity under a screen and a source, and labels it", () => {
    assert.deepEqual(map.sources, ["Shield", "PS5"]);
    assert.equal(activityLabel(map, "projector_ps5"), "Projector · PS5");
    assert.equal(activityLabel(map, "off"), "Off");
    assert.equal(activityLabel(map, "unknown"), null);
  });

  it("refuses screens that are ambiguous or incomplete, saying which", () => {
    assert.throws(() => activityMap([{ name: "Off", activity: "off" }]), /two to four screens/);
    assert.throws(() => activityMap([SCREENS[0], { name: "TV", activity: "tv", sources: { Shield: "tv_shield" } }]), /TV needs an activity or sources, not both/);
    assert.throws(() => activityMap([SCREENS[0], { name: "TV", sources: { Shield: "off" } }]), /activity off appears twice/);
    assert.throws(() => activityMap([SCREENS[0], { icon: "tv", activity: "tv" }]), /screen 2 needs a name/);
    assert.throws(() => activityMap([SCREENS[0], { name: "TV", icon: "monitor", activity: "tv" }]), /icon is off, tv or projector/);
  });

  it("finds what the node offers that the screens don't place, and the other way round", () => {
    assert.deepEqual(mismatches(map, OPTIONS), { unnamed: [], unknown: [] });
    assert.deepEqual(mismatches(map, ["off", "tv_shield", "tv_ps5", "projector_shield", "projector_ps5", "radio"]), { unnamed: ["radio"], unknown: [] });
    assert.deepEqual(mismatches(map, ["off", "tv_shield"]).unknown, ["tv_ps5", "projector_shield", "projector_ps5"]);
  });
});

describe("choosing a screen and a source", () => {
  it("maps a screen and source to one activity; Off takes no source", () => {
    assert.equal(activityFor(map, 0, "PS5"), "off");
    assert.equal(activityFor(map, 1, "PS5"), "tv_ps5");
    assert.equal(activityFor(map, 2, "Shield"), "projector_shield");
    assert.equal(activityFor(map, 1, null), null);
  });

  it("keeps the chosen source when changing screen, and starts a screen on its first source otherwise", () => {
    assert.equal(sourceForScreen(map, 2, "PS5"), "PS5");
    assert.equal(sourceForScreen(map, 1, null), "Shield");
    assert.equal(sourceForScreen(map, 0, "PS5"), null);
  });

  it("disables Source while the screen is Off, and keeps it in place", () => {
    assert.equal(sourceBlocked(map, 0, "Shield"), "No source while the screen is off");
    assert.equal(sourceBlocked(map, null, "PS5"), "No source while the screen is off");
    assert.equal(sourceBlocked(map, 1, "PS5"), null);
  });

  it("outlines the requested choice until the node reports it ready, then fills it (R6)", () => {
    assert.deepEqual(choiceOf(read({}), map), { screen: 1, source: "Shield", settled: true });
    const switching = read({ activity: ["projector_ps5", { options: OPTIONS }], phase: ["transitioning", { startedAt: "2026-12-24T18:00:00Z", degraded: [] }] });
    assert.deepEqual(choiceOf(switching, map), { screen: 2, source: "PS5", settled: false });
  });
});

describe("what the theatre says", () => {
  it("names the phase", () => {
    assert.deepEqual(phaseOf(read({})), { word: "Ready", tone: "ok" });
    assert.deepEqual(phaseOf(read({ phase: "confirming" })), { word: "Switching", tone: "busy" });
    assert.deepEqual(phaseOf(read({ availability: "degraded" })), { word: "Degraded", tone: "warn" });
    assert.deepEqual(phaseOf(read({ phase: "failed" })), { word: "Failed", tone: "bad" });
    assert.deepEqual(phaseOf(read({ activity: "unavailable" })), { word: "Unavailable", tone: "bad" });
  });

  it("gives each target its own status, a manual change and its failure, in a word that fits a tile", () => {
    const view = read({
      display_health: "transitioning",
      avr_health: ["ready", { classification: "manual_override" }],
      source_health: ["failed", { failure: { operation: "activate", reason: "no-response" } }],
      lighting_health: "waiting_for_source",
      backlighting_health: "unknown",
    });
    assert.deepEqual(view.targets.map(targetOf), [
      { word: "Switching", tone: "warn" },
      { word: "By hand", tone: "warn" },
      { word: "No answer", tone: "fail" },
      { word: "Waiting", tone: "warn" },
      { word: "—", tone: "none" },
    ]);
  });

  it("marks a target the transition left degraded, and says so in the status line", () => {
    const view = read({ availability: "degraded", phase: ["ready", { startedAt: null, completedAt: null, degraded: [{ target: "lighting", reason: "stale" }] }] });
    assert.deepEqual(targetOf(view.targets[3]!), { word: "Stale", tone: "warn" });
    assert.equal(status(view), "Degraded · Lighting hasn't reported lately");
    assert.equal(healthOf(view), "warn");
  });

  it("says where it's switching to, what failed, and how long the last switch took", () => {
    const switching = read({ activity: ["projector_ps5", { options: OPTIONS }], phase: ["transitioning", { startedAt: "2026-12-24T18:00:00Z", degraded: [] }], display_health: "transitioning" });
    assert.equal(status(switching), "Switching · to Projector · PS5");
    assert.deepEqual(progressOf(switching, clock), { text: "4 of 5 ready · started 18:00", fraction: 0.8 });
    const failed = read({ phase: "failed", failure: "no-response", source_health: ["failed", { failure: { reason: "no-response" } }] });
    assert.equal(status(failed), "Failed · Source didn't answer; choose an activity to try again");
    assert.equal(healthOf(failed), "fail");
    assert.equal(progressOf(read({}), clock).text, "Took 29 s");
    assert.equal(status(read({})), "Ready · since 14:09");
  });

  it("says the controller isn't running when its entities are unavailable", () => {
    const view = read({ activity: "unavailable", current: "unavailable", phase: "unavailable" });
    assert.equal(view.unavailable, true);
    assert.equal(status(view), "Unavailable · the theatre controller isn't running");
    assert.equal(healthOf(view), "fail");
  });
});
