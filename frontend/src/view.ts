// Translate the node's Home Assistant entities into a neutral view of one
// channel, and decide what the card says about it. No DOM here: this module is
// the adapter for Home Assistant's sentinels ("unknown", "unavailable", the
// node's "None") and the card's domain rules.

import type { ChannelInfo, HassEntity, Role } from "./hass.ts";
import { isOutcome, type Failure, type LastRequest } from "./request.ts";
import { readWeek, type Week } from "./schedule.ts";

export type Mode = "auto" | "heat" | "off";
export type OverrideKind = "schedule" | "manual" | "hold" | "boost" | "off";

/** What ending a hold or boost goes back to, as the node publishes it (then_mode, then_target_c). */
export interface Then {
  readonly mode: Mode;
  /** Heat's setpoint on the heating channel; null otherwise. */
  readonly targetC: number | null;
}

export interface Override {
  readonly kind: OverrideKind;
  readonly targetC: number | null;
  readonly end: Date | null;
  /** Null while nothing is held or boosted, or when the node doesn't know. */
  readonly then: Then | null;
}

export interface ChannelView {
  readonly heating: boolean;
  readonly unavailable: boolean;
  readonly stale: boolean;
  readonly mode: Mode | null;
  /** Heating target; null when the node reports none (the schedule's off period). */
  readonly targetC: number | null;
  readonly roomC: number | null;
  readonly cylinderC: number | null;
  readonly calling: boolean | null;
  readonly boost: boolean;
  readonly boostMinutesLeft: number | null;
  readonly override: Override | null;
  readonly ready: boolean | null;
  readonly readyAt: Date | null;
  readonly nextChange: Date | null;
  readonly lastReported: Date | null;
  /** The channel's last request and its outcome; null before any. */
  readonly lastRequest: LastRequest | null;
  readonly week: Week;
}

const SENTINELS: Readonly<Record<string, true>> = { "": true, unknown: true, unavailable: true, None: true, none: true, null: true };

function known(state: string | undefined): string | null {
  return state === undefined || SENTINELS[state] === true ? null : state;
}

export function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || known(value) === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function dateOf(value: unknown): Date | null {
  if (typeof value !== "string" || known(value) === null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function onOff(state: string | undefined): boolean | null {
  const s = known(state);
  return s === "on" ? true : s === "off" ? false : null;
}

const MODES: Readonly<Record<Mode, true>> = { auto: true, heat: true, off: true };
const OVERRIDES: Readonly<Record<OverrideKind, true>> = { schedule: true, manual: true, hold: true, boost: true, off: true };

const isMode = (value: string | null): value is Mode => value !== null && Object.hasOwn(MODES, value);
const isOverride = (value: string | null): value is OverrideKind => value !== null && Object.hasOwn(OVERRIDES, value);

export type States = Readonly<Record<string, HassEntity | undefined>>;

export function readChannel(channel: ChannelInfo, states: States): ChannelView {
  const entity = (role: Role): HassEntity | undefined => {
    const id = channel.entities[role];
    return id === undefined ? undefined : states[id];
  };
  const state = (role: Role): string | undefined => entity(role)?.state;
  const heating = channel.channel === "heating";
  const modeControl = entity("mode_control");
  const mode = known(modeControl?.state);
  const minutes = numberOf(state("boost_minutes_left"));
  const override = entity("override");
  const overrideKind = known(override?.state);
  const request = entity("last_request");
  return {
    heating,
    unavailable: modeControl === undefined || modeControl.state === "unavailable",
    stale: onOff(state("reporting")) === true,
    mode: isMode(mode) ? mode : null,
    targetC: heating ? numberOf(state("target")) : null,
    roomC: heating ? numberOf(state("room_temperature")) : null,
    cylinderC: heating ? null : numberOf(state("cylinder_temperature")),
    calling: onOff(state("calling")),
    boost: onOff(state("boost")) === true,
    boostMinutesLeft: minutes !== null && minutes > 0 ? Math.round(minutes) : null,
    override:
      override !== undefined && isOverride(overrideKind)
        ? {
            kind: overrideKind,
            targetC: numberOf(override.attributes["target_c"]),
            end: dateOf(override.attributes["ends_at"]),
            then: thenOf(override.attributes["then_mode"], override.attributes["then_target_c"]),
          }
        : null,
    ready: onOff(state("ready")),
    readyAt: dateOf(state("ready_at")),
    nextChange: dateOf(state("next_schedule_change")),
    lastReported: dateOf(state("last_reported")),
    lastRequest:
      request === undefined || known(request.state) === null
        ? null
        : {
            requestId: typeof request.attributes["requestId"] === "string" ? request.attributes["requestId"] : null,
            outcome: isOutcome(request.attributes["outcome"]) ? request.attributes["outcome"] : null,
            reason: typeof request.attributes["reason"] === "string" ? request.attributes["reason"] : null,
          },
    week: readWeek(entity("schedule")),
  };
}

/** True when a boost or hold is in charge, so the mode underneath is outlined, not filled. */
export function overriding(view: ChannelView): boolean {
  return view.boost || view.override?.kind === "hold" || view.override?.kind === "boost";
}

function thenOf(mode: unknown, targetC: unknown): Then | null {
  const m = typeof mode === "string" ? known(mode) : null;
  return isMode(m) ? { mode: m, targetC: numberOf(targetC) } : null;
}

/**
 * The mode a hold or boost hands back to, only as the node publishes it. Mode reads
 * heat during either (as the receiver's own app shows it), so it can't be the answer.
 */
export function afterOverride(view: ChannelView): Mode | null {
  return view.override?.then?.mode ?? null;
}

/** "schedule", "heat 20.5 °C", "on", "off": what ending the hold or boost goes back to, or null when unknown. */
export function thenWords(view: ChannelView): string | null {
  const then = view.override?.then;
  if (!then) return null;
  switch (then.mode) {
    case "auto": return "schedule";
    case "off": return "off";
    case "heat":
      if (!view.heating) return "on";
      return then.targetC !== null ? `heat ${degrees(then.targetC)}` : "heat";
  }
}

/** What the boost picker still needs, in words, or null when it is complete. */
export function boostMissing(heating: boolean, temperatureC: number | null, minutes: number | null): string | null {
  const needTemperature = heating && temperatureC === null;
  const needTime = minutes === null;
  if (needTemperature && needTime) return "a temperature and a duration";
  if (needTemperature) return "a temperature";
  if (needTime) return "a duration";
  return null;
}

/** Why Boost can't be pressed now, or null when it can (R4). */
export function boostBlocked(view: ChannelView): string | null {
  if (view.boost) return null;
  if (view.unavailable) return "Boost is unavailable until the channel reports";
  if (view.mode === "off") return "Boost is unavailable while off";
  if (view.mode === null) return "Boost is unavailable until the mode is known";
  return null;
}

/** Whether the hot water is ready and, if not, when it should be: "Ready", "Not ready · about 10:51". */
export function readinessOf(view: ChannelView, now: Date, clock: (date: Date) => string): string {
  const off = view.mode === "off" || view.unavailable;
  if (view.ready === true) return "Ready";
  if (view.readyAt && !off && view.readyAt > now && (view.calling !== false || view.boost)) return `Not ready · about ${clock(view.readyAt)}`;
  return view.ready === false ? "Not ready · no estimate" : "Readiness unknown";
}

export type Health = "ok" | "warn" | "fail";

/** The header dot: green while reporting, amber when stale or never reported, red when unavailable (R6). */
export function healthOf(view: ChannelView): Health {
  if (view.unavailable) return "fail";
  return view.stale || view.lastReported === null ? "warn" : "ok";
}

export interface StatusContext {
  readonly now: Date;
  readonly clock: (date: Date) => string;
  readonly failure: Failure | null;
  readonly pickerMissing: string | null | undefined;
}

export interface Status {
  /** Sentence segments; the first is emphasised. */
  readonly lead: string;
  readonly rest: string;
  readonly warn: boolean;
  /** The override the status line's End control ends, when there is one. */
  readonly endable: "boost" | "hold" | null;
}

const degrees = (c: number): string => (Number.isInteger(c) ? `${c} °C` : `${c.toFixed(1)} °C`);

/** The status line: what is in charge and until when (R6, R8, R13). */
export function statusOf(view: ChannelView, ctx: StatusContext): Status {
  const thing = view.heating ? "heating" : "hot water";
  const plain = (lead: string, rest = "", warn = false): Status => ({ lead, rest, warn, endable: null });
  if (ctx.failure !== null) return plain(ctx.failure.lead, ` · ${ctx.failure.detail}`, true);
  if (view.unavailable) return plain("Unavailable", ` · the ${thing} channel isn't reporting to Home Assistant`, true);
  if (view.stale) return plain("No recent report", " · readings may be out of date", true);
  if (view.lastReported === null) return plain("No report yet", ` · waiting for the ${thing} receiver`, true);
  if (ctx.pickerMissing !== undefined) {
    return ctx.pickerMissing === null
      ? plain("Ready to start", " · nothing is sent until you press Start")
      : plain(`Choose ${ctx.pickerMissing}`);
  }
  const next = view.nextChange ? ` · next ${ctx.clock(view.nextChange)}` : "";
  const o = view.override;
  if (o && (o.kind === "hold" || o.kind === "boost")) {
    const target = o.targetC !== null ? ` ${degrees(o.targetC)}` : "";
    const until = o.end ? `until ${ctx.clock(o.end)}` : "until unknown";
    // What follows only as the node publishes it (then_mode); nothing when it doesn't know.
    const then = thenWords(view);
    return { lead: o.kind === "hold" ? "Hold" : "Boost", rest: `${target} ${until}${then ? ` · then ${then}` : ""}`, warn: false, endable: o.kind };
  }
  if (view.boost) {
    const target = view.heating && view.targetC !== null ? ` ${degrees(view.targetC)}` : "";
    const until = view.boostMinutesLeft !== null
      ? `until ${ctx.clock(new Date(ctx.now.getTime() + view.boostMinutesLeft * 60_000))}`
      : "end unknown";
    return { lead: "Boost", rest: `${target} ${until}`, warn: false, endable: "boost" };
  }
  switch (view.mode) {
    case "auto":
      // "Schedule", not "Schedule on": in Auto the hot water may be off by schedule.
      if (!view.heating) return plain("Schedule", next);
      return view.targetC === null ? plain("Off by schedule", next) : plain("Schedule", ` ${degrees(view.targetC)}${next}`);
    case "heat":
      return plain(
        view.heating ? "Heat" : "On",
        `${view.heating && view.targetC !== null ? ` ${degrees(view.targetC)}` : ""} · not following the schedule`,
      );
    case "off":
      return plain("Off", ` · ${thing} won't come on`);
    case null:
      return plain("Mode unknown", " · waiting for the receiver");
  }
}
