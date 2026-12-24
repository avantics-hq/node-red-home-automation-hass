// nrha-theatre-card: one fixed-size card for a theatre state contract, built
// to docs/ux-guide.html. Presentation and orchestration only: what to show
// comes from ./view.ts; requests go through the node's own activity select.

import { clockFormatter, escapeHtml } from "../format.ts";
import { WS_CHANNELS, type ChannelInfo, type ChannelsResult, type HomeAssistant } from "../hass.ts";
import { svgIcon } from "../icons.ts";
import type { Failure } from "../request.ts";
import { THEATRE_STYLE } from "./styles.ts";
import {
  TARGETS, TARGET_NAMES, activityFor, activityLabel, activityMap, choiceOf, healthOf, mismatches, phaseOf, progressOf, readTheatre,
  sourceBlocked, sourceForScreen, statusOf, switching, targetOf, type ActivityMap, type ScreenConfig, type TheatreView,
} from "./view.ts";

/** How long the node may take to take a request (its desired activity changes once it does). */
const ACCEPT_MS = 15_000;

export interface TheatreCardConfig {
  readonly type: string;
  readonly device_id: string;
  readonly name?: string;
  readonly show_name?: boolean;
  /** How the node's activities read as a screen and a source; the node doesn't publish its profiles. */
  readonly screens: readonly ScreenConfig[];
}

interface Pending {
  readonly key: string;
  readonly activity: string;
  readonly timer: number;
}

export class NrhaTheatreCard extends HTMLElement {
  static getStubConfig(): Partial<TheatreCardConfig> {
    return {
      device_id: "",
      screens: [
        { name: "Off", icon: "off", activity: "off" },
        { name: "TV", icon: "tv", sources: { Shield: "tv_shield", PS5: "tv_ps5" } },
        { name: "Projector", icon: "projector", sources: { Shield: "projector_shield", PS5: "projector_ps5" } },
      ],
    };
  }

  readonly #root: ShadowRoot;
  #config: TheatreCardConfig | null = null;
  #map: ActivityMap | null = null;
  #hassObj: HomeAssistant | null = null;
  #channel: ChannelInfo | null = null;
  #resolving = false;
  #resolveError: string | null = null;
  #built = false;
  #pending: Pending | null = null;
  #failure: Failure | null = null;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }

  setConfig(config: TheatreCardConfig): void {
    if (typeof config.device_id !== "string" || config.device_id === "") throw new Error("Choose a theatre: device_id is required");
    const map = activityMap(config.screens);
    if (this.#config && this.#config.device_id !== config.device_id) {
      this.#channel = null;
      this.#resolveError = null;
    }
    this.#config = config;
    this.#map = map;
    this.#built = false;
    this.render();
  }

  set hass(hass: HomeAssistant) {
    this.#hassObj = hass;
    if (!this.#channel && !this.#resolving && this.#resolveError === null) void this.resolve();
    this.settlePending();
    this.render();
  }

  getCardSize(): number {
    return 10;
  }

  getGridOptions(): Record<string, number> {
    return { columns: 12, rows: 8, min_columns: 6, min_rows: 8, max_rows: 8 };
  }

  private async resolve(): Promise<void> {
    const hass = this.#hassObj;
    const config = this.#config;
    if (!hass || !config) return;
    this.#resolving = true;
    try {
      const result = await hass.callWS<ChannelsResult>({ type: WS_CHANNELS });
      const channel = result.channels.find((c) => c.device_id === config.device_id);
      if (!channel) throw new Error("This theatre isn't set up in the Node-RED Home Automation integration");
      if (channel.channel !== "theatre") throw new Error("This is a heating or hot water channel: use the channel card");
      this.#channel = channel;
      this.#built = false;
    } catch (error) {
      this.#resolveError = error instanceof Error ? error.message : String(error);
    } finally {
      this.#resolving = false;
      this.render();
    }
  }

  private view(): TheatreView | null {
    return this.#hassObj && this.#channel ? readTheatre(this.#channel, this.#hassObj.states) : null;
  }

  // ---------- requests (R2, R6) ----------

  /** The node has taken a request once its desired activity is the one asked for. */
  private settlePending(): void {
    if (this.#pending && this.view()?.desired === this.#pending.activity) {
      window.clearTimeout(this.#pending.timer);
      this.#pending = null;
    }
  }

  private async request(activity: string, key: string): Promise<void> {
    const hass = this.#hassObj;
    const entity = this.#channel?.entities.activity;
    if (!hass || entity === undefined || this.#pending) return;
    this.#failure = null;
    const timer = window.setTimeout(() => {
      this.#pending = null;
      this.#failure = { lead: "Not taken", detail: "the theatre controller didn't take the request" };
      this.render();
    }, ACCEPT_MS);
    this.#pending = { key, activity, timer };
    this.render();
    try {
      await hass.callService("select", "select_option", { entity_id: entity, option: activity });
    } catch (error) {
      window.clearTimeout(timer);
      this.dropPending(timer);
      this.#failure = { lead: "Not taken", detail: error instanceof Error ? error.message : String(error) };
      this.render();
    }
  }

  /** Forget a request, unless a later one has replaced it meanwhile. */
  private dropPending(timer: number): void {
    if (this.#pending?.timer === timer) this.#pending = null;
  }

  private chooseScreen(screen: number): void {
    const map = this.#map;
    const view = this.view();
    if (!map || !view) return;
    const activity = activityFor(map, screen, sourceForScreen(map, screen, choiceOf(view, map).source));
    if (activity !== null && activity !== view.desired) void this.request(activity, `screen-${screen}`);
  }

  private chooseSource(source: string): void {
    const map = this.#map;
    const view = this.view();
    if (!map || !view) return;
    const { screen } = choiceOf(view, map);
    const activity = screen === null ? null : activityFor(map, screen, source);
    if (activity !== null && activity !== view.desired) void this.request(activity, `source-${source}`);
  }

  // ---------- DOM ----------

  private el(selector: string): HTMLElement {
    const found = this.#root.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`nrha-theatre-card: missing ${selector}`);
    return found;
  }

  private build(map: ActivityMap): void {
    this.#root.innerHTML = `<style>${THEATRE_STYLE}</style>
<div class="card" part="card">
  <div class="header"><span class="name"></span><span class="health" role="img"><span class="dot"></span></span></div>
  <div class="stage">
    <div class="activity"><div class="phase"></div><div class="label"></div><div class="sub"></div><div class="bar"><i></i></div></div>
    <ul class="tiles" aria-label="Devices">${TARGETS.map((t) => `<li class="tile" data-target="${t}"><span class="dot"></span><span class="what">${TARGET_NAMES[t]}</span><span class="how"></span></li>`).join("")}</ul>
  </div>
  <div class="status" role="status" aria-live="polite"><span class="stext"><b class="lead"></b><span class="rest"></span></span></div>
  <div class="controls">
    <div class="row screens" role="radiogroup" aria-label="Screen" style="--n:${map.screens.length}">${map.screens.map((s, i) =>
      `<button class="opt" role="radio" aria-checked="false" data-screen="${i}">${s.icon ? svgIcon(s.icon) : ""}<span>${escapeHtml(s.name)}</span></button>`).join("")}</div>
    <div class="row sources" role="radiogroup" aria-label="Source" style="--n:${map.sources.length}">${map.sources.map((s) =>
      `<button class="opt" role="radio" aria-checked="false" data-source="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join("")}</div>
  </div>
</div>`;
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".opt[data-screen]")) {
      button.addEventListener("click", () => { this.chooseScreen(Number(button.dataset["screen"])); });
    }
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".opt[data-source]")) {
      button.addEventListener("click", () => { this.chooseSource(button.dataset["source"] ?? ""); });
    }
    for (const row of this.#root.querySelectorAll<HTMLElement>(".row")) row.addEventListener("keydown", (event) => { this.rowKeys(row, event); });
    this.#built = true;
  }

  /** Arrow keys move focus within a choice row, as in a radio group. */
  private rowKeys(row: HTMLElement, event: KeyboardEvent): void {
    const buttons = [...row.querySelectorAll<HTMLButtonElement>(".opt:not(:disabled)")];
    const index = buttons.indexOf(this.#root.activeElement as HTMLButtonElement);
    const delta = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (index < 0 || delta === undefined) return;
    event.preventDefault();
    buttons[(index + delta + buttons.length) % buttons.length]?.focus();
  }

  // ---------- render ----------

  private render(): void {
    const config = this.#config;
    const map = this.#map;
    if (!config || !map) return;
    const view = this.view();
    const problem = this.#resolveError ?? (view ? this.configProblem(map, view) : null);
    if (!view || problem !== null) {
      this.renderPlaceholder(config, problem ?? "Loading…");
      return;
    }
    if (!this.#built) this.build(map);
    const clock = clockFormatter(this.#hassObj?.locale?.language ?? this.#hassObj?.language ?? "en");
    this.renderHeader(config, view);
    this.renderStage(map, view, clock);
    const status = statusOf(view, map, { clock, failure: this.#failure });
    this.el(".lead").textContent = status.lead;
    this.el(".rest").textContent = status.rest;
    this.el(".status").className = `status${status.tone === "plain" ? "" : ` ${status.tone}`}`;
    this.renderControls(map, view);
  }

  /** The configuration must name exactly the node's activities: a request for any other would be refused. */
  private configProblem(map: ActivityMap, view: TheatreView): string | null {
    if (view.options.length === 0) return null;
    const { unnamed, unknown } = mismatches(map, view.options);
    if (unknown.length > 0) return `The card's screens name activities the theatre doesn't have: ${unknown.join(", ")}`;
    if (unnamed.length > 0) return `The card's screens don't place these theatre activities: ${unnamed.join(", ")}`;
    return null;
  }

  private renderHeader(config: TheatreCardConfig, view: TheatreView): void {
    const name = this.el(".name");
    name.hidden = config.show_name === false;
    name.textContent = config.name ?? this.#channel?.title ?? "";
    const health = this.el(".health");
    const label = view.unavailable ? "Unavailable" : view.readiness === null ? "Readiness unknown" : `Readiness: ${view.readiness}`;
    health.className = `health ${healthOf(view)}`;
    health.setAttribute("aria-label", label);
    health.title = label;
  }

  private renderStage(map: ActivityMap, view: TheatreView, clock: (d: Date) => string): void {
    const phase = phaseOf(view);
    const phaseEl = this.el(".phase");
    phaseEl.textContent = phase.word;
    phaseEl.className = `phase ${phase.tone}`;
    // While switching, or after a switch failed, the activity asked for; otherwise the one the node reports.
    const shown = switching(view.phase) || view.phase === "failed" ? view.desired : view.current;
    this.el(".label").textContent = activityLabel(map, shown) ?? (shown === null || shown === "unknown" ? "—" : shown);
    const progress = progressOf(view, clock);
    this.el(".sub").textContent = view.unavailable ? "—" : progress.text;
    const bar = this.el(".bar");
    bar.classList.toggle("on", progress.fraction !== null);
    this.el(".bar i").style.width = `${Math.round((progress.fraction ?? 0) * 100)}%`;
    for (const t of view.targets) {
      const tile = this.el(`.tile[data-target="${t.target}"]`);
      const shownTarget = targetOf(t);
      const dot = tile.querySelector<HTMLElement>(".dot");
      if (dot) dot.className = `dot ${view.unavailable ? "none" : shownTarget.tone}`;
      const how = tile.querySelector<HTMLElement>(".how");
      if (how) how.textContent = view.unavailable ? "—" : shownTarget.word;
      tile.setAttribute("aria-label", `${TARGET_NAMES[t.target]}: ${view.unavailable ? "unknown" : shownTarget.word}`);
    }
  }

  private renderControls(map: ActivityMap, view: TheatreView): void {
    const choice = choiceOf(view, map);
    const unavailable = view.unavailable ? "Unavailable: the theatre controller isn't running" : null;
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".opt[data-screen]")) {
      const index = Number(button.dataset["screen"]);
      this.renderOption(button, index === choice.screen, choice.settled, `screen-${index}`, unavailable);
    }
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".opt[data-source]")) {
      const source = button.dataset["source"] ?? "";
      this.renderOption(button, source === choice.source, choice.settled, `source-${source}`, unavailable ?? sourceBlocked(map, choice.screen, source));
    }
    // A row with nothing chosen still takes focus, at its first enabled option.
    for (const row of this.#root.querySelectorAll<HTMLElement>(".row")) {
      const options = [...row.querySelectorAll<HTMLButtonElement>(".opt")];
      if (!options.some((o) => o.tabIndex === 0 && !o.disabled)) {
        const first = options.find((o) => !o.disabled);
        if (first) first.tabIndex = 0;
      }
    }
  }

  private renderOption(button: HTMLButtonElement, chosen: boolean, settled: boolean, key: string, disabledWhy: string | null): void {
    button.setAttribute("aria-checked", String(chosen));
    button.classList.toggle("settled", chosen && settled);
    button.classList.toggle("pending", this.#pending?.key === key);
    button.disabled = disabledWhy !== null;
    button.tabIndex = chosen ? 0 : -1;
    button.setAttribute("aria-description", disabledWhy ?? (chosen && !settled ? "Requested; waiting for the theatre to be ready" : ""));
  }

  private renderPlaceholder(config: TheatreCardConfig, text: string): void {
    this.#root.innerHTML = `<style>${THEATRE_STYLE}</style><div class="card"><div class="header"><span class="name">${escapeHtml(config.name ?? "Theatre")}</span></div>
<div class="stage placeholder"></div></div>`;
    this.el(".placeholder").textContent = text;
    this.#built = false;
  }
}
