import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChannelInfo, HassEntity } from "../../src/hass.ts";
import {
  activityFor, activityLabel, activityMap, choiceOf, healthOf, phaseOf, progressOf, readLabels, readTheatre, sourceBlocked,
  sourceForScreen, statusOf, targetOf, type Profile, type TheatreView,
} from "../../src/theatre/view.ts";

/** The select's activities attribute, as node 8.3.0 publishes the lounge theatre's profiles. */
const PUBLISHED = {
  off: { display: "off", source: null, avrSource: null },
  tv_shield: { display: "tv", source: "shield", avrSource: "shield" },
  tv_ps5: { display: "tv", source: "playstation", avrSource: "playstation" },
  projector_shield: { display: "projector", source: "shield", avrSource: "shield" },
  projector_ps5: { display: "projector", source: "playstation", avrSource: "playstation" },
};
const OPTIONS = ["off", "tv_shield", "tv_ps5", "projector_shield", "projector_ps5"];
const PROFILES: Record<string, Profile> = Object.fromEntries(Object.entries(PUBLISHED).map(([a, p]) => [a, { display: p.display, source: p.source }]));
const map = activityMap(PROFILES, OPTIONS, { playstation: "PS5" });
const ROLES = ["activity", "current", "phase", "availability", "failure", "display_health", "avr_health", "source_health", "lighting_health", "backlighting_health"] as const;

const info: ChannelInfo = {
  entry_id: "e", title: "Lounge Theatre Controller", device_id: "d", channel: "theatre", base_topic: null,
  entities: Object.fromEntries(ROLES.map((r) => [r, `x.lounge_theatre_${r}`])),
};

type Value = string | [string, Record<string, unknown>];
function read(values: Partial<Record<(typeof ROLES)[number], Value>>): TheatreView {
  const all: Partial<Record<(typeof ROLES)[number], Value>> = {
    activity: ["tv_shield", { options: OPTIONS, activities: PUBLISHED }], current: "tv_shield", availability: "available", failure: "",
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

describe("the node's activity profiles (8.3.0)", () => {
  it("reads them from the Requested activity select", () => {
    assert.deepEqual(read({}).profiles, PROFILES);
    assert.equal(read({ activity: ["tv_shield", { options: OPTIONS }] }).profiles, null, "a node before 8.3.0");
  });

  it("makes screens and sources in the node's order, named by the node's words or the card's labels", () => {
    assert.deepEqual(map.screens.map((s) => [s.id, s.name, s.icon]), [["off", "Off", "off"], ["tv", "TV", "tv"], ["projector", "Projector", "projector"]]);
    assert.deepEqual(map.sources, ["shield", "playstation"]);
    assert.deepEqual([...map.sourceNames.values()], ["Shield", "PS5"]);
    assert.equal(activityLabel(map, "projector_ps5"), "Projector · PS5");
    assert.equal(activityLabel(map, "off"), "Off");
    assert.equal(activityLabel(map, "unknown"), null);
    const unlabelled = activityMap(PROFILES, OPTIONS, {});
    assert.equal(activityLabel(unlabelled, "tv_ps5"), "TV · Playstation", "without labels, the node's id, capitalised");
    assert.equal(activityLabel(activityMap(PROFILES, OPTIONS, { tv: "Television" }), "tv_shield"), "Television · Shield");
  });

  it("says why it can't show the node's activities, rather than guessing", () => {
    assert.throws(() => activityMap(null, OPTIONS, {}), /needs node 8.3.0 or later/);
    assert.throws(() => activityMap(PROFILES, [...OPTIONS, "radio"], {}), /doesn't say which screen these activities use: radio/);
    assert.throws(() => activityMap({ ...PROFILES, tv_ps5: { display: null, source: "playstation" } }, OPTIONS, {}), /use: tv_ps5/);
    assert.throws(() => activityMap({ ...PROFILES, tv_ps5: { display: "tv", source: "shield" } }, OPTIONS, {}), /tv_ps5 and tv_shield both show tv with shield/);
    assert.throws(() => activityMap({ off: PROFILES["off"]! }, ["off"], {}), /use 1 screens; the card shows two to four/);
  });

  it("checks the card's labels", () => {
    assert.deepEqual(readLabels(undefined), {});
    assert.deepEqual(readLabels({ playstation: "PS5" }), { playstation: "PS5" });
    assert.throws(() => readLabels({ playstation: "" }), /labels: map/);
    assert.throws(() => readLabels(["PS5"]), /labels: map/);
  });
});

describe("choosing a screen and a source", () => {
  it("maps a screen and source to one activity; Off takes no source", () => {
    assert.equal(activityFor(map, 0, "playstation"), "off");
    assert.equal(activityFor(map, 1, "playstation"), "tv_ps5");
    assert.equal(activityFor(map, 2, "shield"), "projector_shield");
    assert.equal(activityFor(map, 1, null), null);
  });

  it("keeps the chosen source when changing screen, and starts a screen on its first source otherwise", () => {
    assert.equal(sourceForScreen(map, 2, "playstation"), "playstation");
    assert.equal(sourceForScreen(map, 1, null), "shield");
    assert.equal(sourceForScreen(map, 0, "playstation"), null);
  });

  it("disables Source while the screen is Off, and keeps it in place", () => {
    assert.equal(sourceBlocked(map, 0, "shield"), "No source while the screen is off");
    assert.equal(sourceBlocked(map, null, "playstation"), "No source while the screen is off");
    assert.equal(sourceBlocked(map, 1, "playstation"), null);
  });

  it("outlines the requested choice until the node reports it ready, then fills it (R6)", () => {
    assert.deepEqual(choiceOf(read({}), map), { screen: 1, source: "shield", settled: true });
    const switching = read({ activity: ["projector_ps5", { options: OPTIONS }], phase: ["transitioning", { startedAt: "2026-12-24T18:00:00Z", degraded: [] }] });
    assert.deepEqual(choiceOf(switching, map), { screen: 2, source: "playstation", settled: false });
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
