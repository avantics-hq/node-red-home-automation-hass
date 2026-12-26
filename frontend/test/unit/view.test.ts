import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChannelInfo, HassEntity, Role } from "../../src/hass.ts";
import { afterOverride, boostBlocked, boostMissing, healthOf, readChannel, statusOf, type ChannelView, type StatusContext } from "../../src/view.ts";

const ROLES: readonly Role[] = [
  "mode_control", "target", "boost", "boost_minutes_left", "reporting", "next_schedule_change",
  "room_temperature", "calling", "override", "cylinder_temperature", "ready", "ready_at", "last_reported", "last_request",
];

function channel(kind: ChannelInfo["channel"]): ChannelInfo {
  return {
    entry_id: "e1",
    title: kind === "heating" ? "Heating" : "Hot water",
    device_id: "d1",
    channel: kind,
    base_topic: "home/house/heating",
    entities: Object.fromEntries(ROLES.map((role) => [role, `x.${kind}_${role}`])),
  };
}

/** A channel's states; it has reported two minutes before `ctx.now` unless `values` says otherwise. */
function states(kind: ChannelInfo["channel"], values: Partial<Record<Role, string | [string, Record<string, unknown>]>>) {
  return Object.fromEntries(
    Object.entries({ last_reported: "2026-12-24T09:58:00Z", ...values }).map(([role, value]): [string, HassEntity] => {
      const [state, attributes] = Array.isArray(value) ? value : [value, {}];
      return [`x.${kind}_${role}`, { entity_id: `x.${kind}_${role}`, state, attributes, last_changed: "", last_updated: "" }];
    }),
  );
}

const ctx: StatusContext = {
  now: new Date("2026-12-24T10:00:00Z"),
  clock: (d: Date) => d.toISOString().slice(11, 16),
  failure: null,
  pickerMissing: undefined,
};

const text = (view: ChannelView, extra: Partial<StatusContext> = {}) => {
  const s = statusOf(view, { ...ctx, ...extra });
  return s.lead + s.rest;
};

describe("readChannel", () => {
  it("treats the node's sentinels as unknown rather than as values", () => {
    const view = readChannel(channel("heating"), states("heating", {
      mode_control: "auto", target: "None", room_temperature: "unknown", boost_minutes_left: "0", calling: "unavailable",
    }));
    assert.equal(view.targetC, null);
    assert.equal(view.roomC, null);
    assert.equal(view.boostMinutesLeft, null);
    assert.equal(view.calling, null);
  });

  it("reports a channel whose mode entity is missing or unavailable as unavailable", () => {
    assert.equal(readChannel(channel("heating"), {}).unavailable, true);
    assert.equal(readChannel(channel("heating"), states("heating", { mode_control: "unavailable" })).unavailable, true);
  });

  it("rejects modes and overrides outside the node's vocabulary", () => {
    const view = readChannel(channel("heating"), states("heating", { mode_control: "emergency_heating", override: "frost" }));
    assert.equal(view.mode, null);
    assert.equal(view.override, null);
  });

  it("reads the cylinder only for hot water and the target only for heating", () => {
    const values = { mode_control: "auto", target: "19", cylinder_temperature: "48.5" };
    const water = readChannel(channel("hot_water"), states("hot_water", values));
    const heat = readChannel(channel("heating"), states("heating", values));
    assert.deepEqual([water.targetC, water.cylinderC], [null, 48.5]);
    assert.deepEqual([heat.targetC, heat.cylinderC], [19, null]);
  });
});

describe("statusOf", () => {
  it("says the schedule has the heating off when Auto has no target", () => {
    const view = readChannel(channel("heating"), states("heating", {
      mode_control: "auto", target: "None", next_schedule_change: "2026-12-24T12:00:00Z",
    }));
    assert.equal(text(view), "Off by schedule · next 12:00");
  });

  it("gives a boost's end from the minutes left, and doesn't guess what follows it from Mode", () => {
    // Mode reads heat during a boost that started from auto (node 8.2.1, 2026-12-24).
    const view = readChannel(channel("heating"), states("heating", {
      mode_control: "heat", target: "22", boost: "on", boost_minutes_left: "45",
    }));
    const status = statusOf(view, ctx);
    assert.equal(status.lead + status.rest, "Boost 22 °C until 10:45");
    assert.equal(status.endable, "boost");
    assert.equal(afterOverride(view), null);
  });

  it("prefers the node's override sensor, so a hold isn't called a boost", () => {
    const view = readChannel(channel("heating"), states("heating", {
      mode_control: "heat", target: "18",
      override: ["hold", { target_c: 18, ends_at: "2026-12-24T11:30:00Z", then_mode: "auto", then_target_c: null }],
    }));
    const status = statusOf(view, ctx);
    assert.equal(status.lead + status.rest, "Hold 18 °C until 11:30 · then schedule");
    assert.equal(status.endable, "hold");
    assert.equal(afterOverride(view), "auto", "the node's then_mode, whatever Mode reads");
  });

  it("says what follows only as the node publishes it (8.3.0 then_mode, then_target_c)", () => {
    const heat = (attrs: Record<string, unknown>) => readChannel(channel("heating"), states("heating", {
      mode_control: "heat", target: "22", boost: "on",
      override: ["boost", { target_c: 22, ends_at: "2026-12-24T11:30:00Z", ...attrs }],
    }));
    const fromHeat = heat({ then_mode: "heat", then_target_c: 20.5 });
    assert.equal(text(fromHeat), "Boost 22 °C until 11:30 · then heat 20.5 °C");
    assert.equal(afterOverride(fromHeat), "heat");
    assert.equal(text(heat({ then_mode: "off", then_target_c: null })), "Boost 22 °C until 11:30 · then off");
    const unknown = heat({ then_mode: null, then_target_c: null });
    assert.equal(text(unknown), "Boost 22 °C until 11:30", "a receiver-made hold or an older node: say nothing");
    assert.equal(afterOverride(unknown), null);
    assert.equal(text(heat({ then_mode: "emergency_heating" })), "Boost 22 °C until 11:30", "outside the node's modes");

    const water = readChannel(channel("hot_water"), states("hot_water", {
      mode_control: "heat", boost: "on",
      override: ["boost", { target_c: null, ends_at: "2026-12-24T11:30:00Z", then_mode: "heat", then_target_c: null }],
    }));
    assert.equal(text(water), "Boost until 11:30 · then on", "hot water's heat is On on this card");
  });

  it("takes a boost's target and end from the Override sensor when the node publishes one", () => {
    const view = readChannel(channel("heating"), states("heating", {
      mode_control: "auto", boost: "on", override: ["boost", { target_c: 22.5, ends_at: "2026-12-24T11:30:00Z" }],
    }));
    const status = statusOf(view, ctx);
    assert.equal(status.lead + status.rest, "Boost 22.5 °C until 11:30");
    assert.equal(status.endable, "boost");
  });

  it("puts a failed request before everything else and an unavailable channel before the mode", () => {
    const view = readChannel(channel("heating"), states("heating", { mode_control: "unavailable" }));
    assert.match(text(view, { failure: { lead: "Refused", detail: "the channel is off" } }), /^Refused · the channel is off$/);
    assert.match(text(view), /^Unavailable/);
  });

  it("tells the user what the boost picker still needs", () => {
    const view = readChannel(channel("heating"), states("heating", { mode_control: "auto", target: "19" }));
    assert.equal(text(view, { pickerMissing: "a duration" }), "Choose a duration");
    assert.equal(text(view, { pickerMissing: null }), "Ready to start · nothing is sent until you press Start");
  });
});

describe("report health", () => {
  const view = (values: Partial<Record<Role, string>>) => readChannel(channel("heating"), states("heating", { mode_control: "auto", ...values }));

  it("is green while reporting, amber when stale or never reported, red when unavailable", () => {
    assert.equal(healthOf(view({})), "ok");
    assert.equal(healthOf(view({ reporting: "on" })), "warn");
    assert.equal(healthOf(view({ last_reported: "None" })), "warn");
    assert.equal(healthOf(view({ mode_control: "unavailable" })), "fail");
  });

  it("explains an amber dot in the status line", () => {
    assert.equal(text(view({ reporting: "on" })), "No recent report · readings may be out of date");
    assert.equal(text(view({ last_reported: "None" })), "No report yet · waiting for the heating receiver");
  });
});

describe("readChannel's last request", () => {
  it("reads the node's answer and its caller's id, and nothing before the first request", () => {
    const read = (value: string | [string, Record<string, unknown>]) =>
      readChannel(channel("heating"), states("heating", { mode_control: "auto", last_request: value })).lastRequest;
    assert.equal(read("unknown"), null);
    assert.deepEqual(read(["failed", { requestId: "nrha-1", outcome: "failed", reason: "setpoint-not-kept" }]),
      { requestId: "nrha-1", outcome: "failed", reason: "setpoint-not-kept" });
    assert.deepEqual(read(["confirmed", { requestId: null, outcome: "done", reason: null }]),
      { requestId: null, outcome: null, reason: null });
  });
});

describe("boost rules", () => {
  it("never treats a heating boost as complete without both a temperature and a duration", () => {
    assert.equal(boostMissing(true, null, null), "a temperature and a duration");
    assert.equal(boostMissing(true, 21, null), "a duration");
    assert.equal(boostMissing(true, null, 60), "a temperature");
    assert.equal(boostMissing(true, 21, 60), null);
  });

  it("needs only minutes for hot water", () => {
    assert.equal(boostMissing(false, null, 30), null);
    assert.equal(boostMissing(false, null, null), "a duration");
  });

  it("blocks starting a boost while off or unknown, but always allows ending one", () => {
    const view = (values: Partial<Record<Role, string>>) => readChannel(channel("heating"), states("heating", values));
    assert.equal(boostBlocked(view({ mode_control: "off" })), "Boost is unavailable while off");
    assert.equal(boostBlocked(view({ mode_control: "emergency" })), "Boost is unavailable until the mode is known");
    assert.equal(boostBlocked(view({ mode_control: "off", boost: "on" })), null);
    assert.equal(boostBlocked(view({ mode_control: "auto" })), null);
  });
});
