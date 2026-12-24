// The receiver's weekly schedule as the node publishes it (its Schedule
// sensor's attributes), read for the card's read-only panel. The node owns the
// week; this module only checks its shape and lays it out.

import type { HassEntity } from "./hass.ts";

export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Day = (typeof DAYS)[number];

export interface Step {
  /** Minutes from local midnight. */
  readonly minute: number;
  readonly off: boolean;
  /** Heating only; null for an off step and for hot water. */
  readonly setpointC: number | null;
}

export type Week =
  | { readonly kind: "week"; readonly days: Readonly<Record<Day, readonly Step[]>>; readonly readAt: Date | null }
  /** The node hasn't read every day yet (its state is None until it has). */
  | { readonly kind: "unread" }
  /** Published, but not in the documented shape. */
  | { readonly kind: "invalid" };

const UNREAD: Week = { kind: "unread" };
const INVALID: Week = { kind: "invalid" };
const NOT_A_VALUE: Readonly<Record<string, true>> = { "": true, unknown: true, unavailable: true, None: true };

function minuteOf(from: unknown): number | null {
  if (typeof from !== "string") return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(from);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function stepsOf(raw: unknown): Step[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const steps: Step[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== "object" || item === null) return null;
    const { from, off, setpointC } = item as { from?: unknown; off?: unknown; setpointC?: unknown };
    const minute = minuteOf(from);
    if (minute === null || typeof off !== "boolean") return null;
    if (setpointC !== null && !(typeof setpointC === "number" && Number.isFinite(setpointC))) return null;
    // Each day starts at 00:00 and runs forward.
    if (steps.length === 0 ? minute !== 0 : minute <= (steps.at(-1)?.minute ?? 0)) return null;
    steps.push({ minute, off, setpointC: off ? null : setpointC });
  }
  return steps;
}

export function readWeek(entity: HassEntity | undefined): Week {
  if (entity === undefined || NOT_A_VALUE[entity.state] === true) return UNREAD;
  const days = entity.attributes["days"];
  if (!Array.isArray(days) || days.length !== DAYS.length) return INVALID;
  const byDay: Partial<Record<Day, Step[]>> = {};
  for (const [index, day] of DAYS.entries()) {
    const raw = (days as unknown[])[index] as { day?: unknown; steps?: unknown } | null;
    const steps = raw?.day === day ? stepsOf(raw.steps) : null;
    if (steps === null) return INVALID;
    byDay[day] = steps;
  }
  const readAt = new Date(entity.state);
  return { kind: "week", days: byDay as Record<Day, Step[]>, readAt: Number.isNaN(readAt.getTime()) ? null : readAt };
}

/**
 * The steps where something changes. The receiver keeps six transitions a day
 * and repeats one to fill them (12:00 off, 14:00 off); a repeat changes nothing.
 */
export function changes(steps: readonly Step[]): Step[] {
  return steps.filter((step, i) => {
    const before = steps[i - 1];
    return before === undefined || before.off !== step.off || before.setpointC !== step.setpointC;
  });
}

/** The index of the step in force at `minute`. */
export function stepAt(steps: readonly Step[], minute: number): number {
  let index = 0;
  for (const [i, step] of steps.entries()) if (step.minute <= minute) index = i;
  return index;
}

/** Today and the minute of the day in a time zone (the receiver keeps local time). */
export function localNow(now: Date, timeZone: string | undefined): { day: Day; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  // en-GB names the weekday in English, as DAYS does.
  return { day: part("weekday").toLowerCase() as Day, minute: Number(part("hour")) * 60 + Number(part("minute")) };
}

export const hhmm = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
