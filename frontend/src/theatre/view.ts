// Translate a theatre state contract's Home Assistant entities into a neutral
// view, and decide what the theatre card says about it. The node owns the
// activity, its phase and each target's health; the card's configuration only
// says how its activities read as a screen and a source. No DOM here.

import type { ChannelInfo, HassEntity, TheatreRole } from "../hass.ts";
import type { Failure } from "../request.ts";
import type { Health } from "../view.ts";

export const TARGETS = ["display", "avr", "source", "lighting", "backlighting"] as const;
export type Target = (typeof TARGETS)[number];
export const TARGET_NAMES: Readonly<Record<Target, string>> = {
  display: "Display", avr: "AVR", source: "Source", lighting: "Lighting", backlighting: "Backlighting",
};

const PHASES = {
  idle: true, requested: true, preparing: true, transitioning: true, confirming: true,
  waiting_for_source: true, ready: true, manual_override: true, recovering: true, failed: true,
} as const satisfies Record<string, true>;
export type Phase = keyof typeof PHASES;

const TARGET_STATUSES = {
  discovering: true, transitioning: true, confirming: true, ready: true, waiting_for_source: true, failed: true, unavailable: true,
} as const satisfies Record<string, true>;
export type TargetStatus = keyof typeof TARGET_STATUSES;

const READINESS = { unknown: true, available: true, degraded: true, unavailable: true } as const satisfies Record<string, true>;
export type Readiness = keyof typeof READINESS;

const member = <T extends string>(table: Readonly<Record<T, true>>, value: unknown): value is T =>
  typeof value === "string" && Object.hasOwn(table, value);

// ---------- the card's activity configuration ----------

export type ScreenIcon = "off" | "tv" | "projector";

/** One screen in the card's configuration: a single activity, or one per source. */
export interface ScreenConfig {
  readonly name: string;
  readonly icon?: ScreenIcon;
  readonly activity?: string;
  readonly sources?: Readonly<Record<string, string>>;
}

export interface Screen {
  readonly name: string;
  readonly icon: ScreenIcon | null;
  /** Source name to activity; empty for a screen with one activity. */
  readonly sources: ReadonlyMap<string, string>;
  /** The screen's one activity, when it has no sources. */
  readonly activity: string | null;
}

export interface ActivityMap {
  readonly screens: readonly Screen[];
  /** Every source name, in the order the configuration first names them. */
  readonly sources: readonly string[];
  readonly activities: ReadonlyMap<string, { readonly screen: number; readonly source: string | null }>;
}

const ICONS: Readonly<Record<ScreenIcon, true>> = { off: true, tv: true, projector: true };

/** The card's screens and sources, checked; throws with what is wrong. */
export function activityMap(screens: unknown): ActivityMap {
  if (!Array.isArray(screens) || screens.length < 2 || screens.length > 4) {
    throw new Error("screens: list two to four screens, each with an activity or sources");
  }
  const built: Screen[] = [];
  const sources: string[] = [];
  const activities = new Map<string, { screen: number; source: string | null }>();
  const claim = (activity: unknown, screen: number, source: string | null): string => {
    if (typeof activity !== "string" || activity === "") throw new Error(`screens: ${built.length + 1} names an activity that isn't text`);
    if (activities.has(activity)) throw new Error(`screens: activity ${activity} appears twice`);
    activities.set(activity, { screen, source });
    return activity;
  };
  for (const [index, raw] of (screens as unknown[]).entries()) {
    const config = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Record<keyof ScreenConfig, unknown>>;
    if (typeof config.name !== "string" || config.name === "") throw new Error(`screens: screen ${index + 1} needs a name`);
    if (config.icon !== undefined && !member(ICONS, config.icon)) throw new Error(`screens: ${config.name}'s icon is off, tv or projector`);
    const hasSources = config.sources !== undefined;
    if (hasSources === (config.activity !== undefined)) throw new Error(`screens: ${config.name} needs an activity or sources, not both`);
    const bySource = new Map<string, string>();
    if (hasSources) {
      const entries = typeof config.sources === "object" && config.sources !== null ? Object.entries(config.sources) : [];
      if (entries.length === 0) throw new Error(`screens: ${config.name}'s sources map source names to activities`);
      for (const [source, activity] of entries) {
        bySource.set(source, claim(activity, index, source));
        if (!sources.includes(source)) sources.push(source);
      }
    }
    built.push({
      name: config.name,
      icon: member(ICONS, config.icon) ? config.icon : null,
      sources: bySource,
      activity: hasSources ? null : claim(config.activity, index, null),
    });
  }
  if (sources.length > 4) throw new Error("screens: name at most four sources");
  return { screens: built, sources, activities };
}

/** The activity a screen and source choose: the screen's one activity, or its activity for that source. */
export function activityFor(map: ActivityMap, screen: number, source: string | null): string | null {
  const chosen = map.screens[screen];
  if (!chosen) return null;
  if (chosen.activity !== null) return chosen.activity;
  return source === null ? null : (chosen.sources.get(source) ?? null);
}

/** "TV · Shield", "Off", or null for an activity the configuration doesn't name. */
export function activityLabel(map: ActivityMap, activity: string | null): string | null {
  const at = activity === null ? undefined : map.activities.get(activity);
  if (!at) return null;
  const screen = map.screens[at.screen]?.name ?? "";
  return at.source === null ? screen : `${screen} · ${at.source}`;
}

/** The node's activities the configuration doesn't name, and names the node doesn't offer. */
export function mismatches(map: ActivityMap, options: readonly string[]): { unnamed: string[]; unknown: string[] } {
  return {
    unnamed: options.filter((o) => !map.activities.has(o)),
    unknown: [...map.activities.keys()].filter((a) => !options.includes(a)),
  };
}

// ---------- the node's state ----------

export interface TargetView {
  readonly target: Target;
  readonly status: TargetStatus | null;
  /** A device changed by hand: the node has stopped correcting it. */
  readonly manual: boolean;
  readonly failure: string | null;
  /** Why the transition left this target degraded (stale, unobserved, no-response), if it did. */
  readonly degraded: string | null;
}

export interface TheatreView {
  /** The contract node is offline, so Home Assistant shows its entities unavailable. */
  readonly unavailable: boolean;
  readonly options: readonly string[];
  readonly desired: string | null;
  readonly current: string | null;
  readonly phase: Phase | null;
  readonly readiness: Readiness | null;
  readonly failure: string | null;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
  readonly targets: readonly TargetView[];
}

const SENTINELS: Readonly<Record<string, true>> = { "": true, unknown: true, unavailable: true, None: true, none: true, null: true };
const known = (state: string | undefined): string | null => (state === undefined || SENTINELS[state] === true ? null : state);
const textOf = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const dateOf = (value: unknown): Date | null => {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

export type States = Readonly<Record<string, HassEntity | undefined>>;

export function readTheatre(info: ChannelInfo, states: States): TheatreView {
  const entity = (role: TheatreRole): HassEntity | undefined => {
    const id = info.entities[role];
    return id === undefined ? undefined : states[id];
  };
  const select = entity("activity");
  const phase = entity("phase");
  const options = select?.attributes["options"];
  const degraded = new Map<string, string>();
  const list = phase?.attributes["degraded"];
  if (Array.isArray(list)) {
    for (const item of list as unknown[]) {
      const { target, reason } = (typeof item === "object" && item !== null ? item : {}) as { target?: unknown; reason?: unknown };
      if (typeof target === "string") degraded.set(target, textOf(reason) ?? "degraded");
    }
  }
  const phaseState = known(phase?.state);
  const readiness = known(entity("availability")?.state);
  return {
    unavailable: select === undefined || select.state === "unavailable",
    options: Array.isArray(options) ? options.filter((o): o is string => typeof o === "string") : [],
    desired: known(select?.state),
    current: known(entity("current")?.state),
    phase: member(PHASES, phaseState) ? phaseState : null,
    readiness: member(READINESS, readiness) ? readiness : null,
    failure: known(entity("failure")?.state),
    startedAt: dateOf(phase?.attributes["startedAt"]),
    completedAt: dateOf(phase?.attributes["completedAt"]),
    targets: TARGETS.map((target): TargetView => {
      const health = entity(`${target}_health`);
      const status = known(health?.state);
      const failure = health?.attributes["failure"];
      return {
        target,
        status: member(TARGET_STATUSES, status) ? status : null,
        manual: health?.attributes["classification"] === "manual_override",
        failure: typeof failure === "object" && failure !== null ? textOf((failure as { reason?: unknown }).reason) : textOf(failure),
        degraded: degraded.get(target) ?? null,
      };
    }),
  };
}

// ---------- what the card says ----------

/** The node's reasons, in words; any other reason is shown as the node gave it. */
const REASONS: Readonly<Record<string, string>> = {
  "no-response": "didn't answer",
  "attempts-exhausted": "didn't respond after retries",
  "receiver-not-ready": "receiver wasn't ready",
  "target-failed": "failed",
  unavailable: "is unavailable",
  stale: "hasn't reported lately",
  unobserved: "hasn't reported",
  restart: "Node-RED restarted",
};
export const reasonText = (reason: string): string => REASONS[reason] ?? reason.replaceAll("-", " ");

export const switching = (phase: Phase | null): boolean =>
  phase === "requested" || phase === "preparing" || phase === "transitioning" || phase === "confirming";

export type Tone = "ok" | "busy" | "warn" | "bad" | "idle";

/** The word above the activity, and its tone. */
export function phaseOf(view: TheatreView): { word: string; tone: Tone } {
  if (view.unavailable) return { word: "Unavailable", tone: "bad" };
  switch (view.phase) {
    case "ready":
      return view.readiness === "degraded" ? { word: "Degraded", tone: "warn" } : { word: "Ready", tone: "ok" };
    case "requested":
    case "preparing":
    case "transitioning":
    case "confirming":
      return { word: "Switching", tone: "busy" };
    case "waiting_for_source":
      return { word: "Waiting for source", tone: "warn" };
    case "manual_override":
      return { word: "Changed by hand", tone: "warn" };
    case "recovering":
      return { word: "Checking devices", tone: "busy" };
    case "failed":
      return { word: "Failed", tone: "bad" };
    case "idle":
    case null:
      return { word: "Idle", tone: "idle" };
  }
}

/** A tile has room for a word; the status line says the rest. */
const SHORT: Readonly<Record<string, string>> = { stale: "Stale", unobserved: "Not seen", "no-response": "No answer" };

/** A target tile's word and dot. */
export function targetOf(t: TargetView): { word: string; tone: Health | "none" } {
  if (t.manual) return { word: "By hand", tone: "warn" };
  switch (t.status) {
    case "ready":
      return t.degraded === null ? { word: "Ready", tone: "ok" } : { word: SHORT[t.degraded] ?? "Degraded", tone: "warn" };
    case "failed":
      return { word: t.failure === null ? "Failed" : (SHORT[t.failure] ?? "Failed"), tone: "fail" };
    case "unavailable":
      return { word: "Unavailable", tone: "fail" };
    case "discovering":
    case "confirming":
      return { word: "Checking", tone: "warn" };
    case "transitioning":
      return { word: "Switching", tone: "warn" };
    case "waiting_for_source":
      return { word: "Waiting", tone: "warn" };
    case null:
      return { word: "—", tone: "none" };
  }
}

/** The header dot: green while ready, amber degraded or unknown, red unavailable or failed (R6). */
export function healthOf(view: TheatreView): Health {
  if (view.unavailable || view.readiness === "unavailable" || view.phase === "failed") return "fail";
  return view.readiness === "available" ? "ok" : "warn";
}

/** What the screen and source rows show: the choice, and whether the node has made it ready. */
export function choiceOf(view: TheatreView, map: ActivityMap): { screen: number | null; source: string | null; settled: boolean } {
  const activity = view.desired ?? view.current;
  const at = activity === null ? undefined : map.activities.get(activity);
  return {
    screen: at?.screen ?? null,
    source: at?.source ?? null,
    // R6: the requested choice is outlined until the node reports it ready.
    settled: view.desired !== null && view.desired === view.current && view.phase === "ready",
  };
}

/** Why a source can't be chosen with this screen, or null when it can (R4: it stays in place, disabled). */
export function sourceBlocked(map: ActivityMap, screen: number | null, source: string): string | null {
  const sources = screen === null ? undefined : map.screens[screen]?.sources;
  if (!sources || sources.size === 0) return "No source while the screen is off";
  return sources.has(source) ? null : "This screen doesn't offer this source";
}

/** The source a screen press uses: the chosen source if that screen has it, else the screen's first. */
export function sourceForScreen(map: ActivityMap, screen: number, chosen: string | null): string | null {
  const sources = map.screens[screen]?.sources;
  if (!sources || sources.size === 0) return null;
  return chosen !== null && sources.has(chosen) ? chosen : ([...sources.keys()][0] ?? null);
}

export interface Status {
  readonly lead: string;
  readonly rest: string;
  readonly tone: "plain" | "warn" | "fail";
}

/** The status line (R6, R13). */
export function statusOf(view: TheatreView, map: ActivityMap, ctx: { clock: (d: Date) => string; failure: Failure | null }): Status {
  const plain = (lead: string, rest = "", tone: Status["tone"] = "plain"): Status => ({ lead, rest, tone });
  if (ctx.failure !== null) return plain(ctx.failure.lead, ` · ${ctx.failure.detail}`, "warn");
  if (view.unavailable) return plain("Unavailable", " · the theatre controller isn't running", "fail");
  const failed = view.targets.find((t) => t.status === "failed" || t.status === "unavailable");
  const desired = activityLabel(map, view.desired);
  switch (view.phase) {
    case "failed": {
      const reason = failed?.failure ?? view.failure;
      const what = `${failed ? TARGET_NAMES[failed.target] : "A device"} ${reason === null ? (failed?.status === "unavailable" ? "is unavailable" : "failed") : reasonText(reason)}`;
      return plain("Failed", ` · ${what}; choose an activity to try again`, "fail");
    }
    case "requested":
    case "preparing":
    case "transitioning":
    case "confirming":
      return plain("Switching", desired === null ? "" : ` · to ${desired}`);
    case "waiting_for_source": {
      const reason = view.targets.find((t) => t.target === "source")?.failure ?? null;
      return plain("Waiting for the source", ` · ${reason === null ? "wake it if it doesn't start" : reasonText(reason)}`, "warn");
    }
    case "manual_override": {
      const manual = view.targets.find((t) => t.manual);
      return plain("Changed by hand", ` · ${manual ? `${TARGET_NAMES[manual.target]} was changed; ` : ""}choose an activity to take over`, "warn");
    }
    case "recovering":
      return plain("Checking devices", " · finding out what's on after a restart");
    case "ready": {
      const degraded = view.targets.filter((t) => t.degraded !== null);
      if (view.readiness === "degraded" && degraded.length > 0) {
        return plain("Degraded", ` · ${degraded.map((t) => `${TARGET_NAMES[t.target]} ${reasonText(t.degraded ?? "")}`).join(", ")}`, "warn");
      }
      return plain("Ready", view.completedAt === null ? "" : ` · since ${ctx.clock(view.completedAt)}`);
    }
    case "idle":
    case null:
      return plain("Idle", " · choose an activity");
  }
}

/** Under the activity: how long the switch took, or how far it has got. */
export function progressOf(view: TheatreView, clock: (d: Date) => string): { text: string; fraction: number | null } {
  const ready = view.targets.filter((t) => t.status === "ready").length;
  if (switching(view.phase)) {
    return { text: `${ready} of ${view.targets.length} ready${view.startedAt ? ` · started ${clock(view.startedAt)}` : ""}`, fraction: ready / view.targets.length };
  }
  if (view.phase === "ready" && view.startedAt === null) return { text: "Found as it was", fraction: null };
  if (view.phase === "ready" && view.startedAt && view.completedAt) {
    return { text: `Took ${Math.max(1, Math.round((view.completedAt.getTime() - view.startedAt.getTime()) / 1000))} s`, fraction: null };
  }
  return { text: `${ready} of ${view.targets.length} ready`, fraction: null };
}
