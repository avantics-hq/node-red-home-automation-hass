// nrha-channel-card: one card for a Node-RED Home Automation heating or
// hot-water channel, built to docs/ux-guide.html. This module is presentation
// and orchestration: what to show comes from view.ts, wording from format.ts,
// geometry from dial.ts.

import { CYLINDER_RANGE, TARGET_RANGE, VIEWBOX, arcPath, fractionOf, pointAt, stepWithin, valueAtPoint } from "./dial.ts";
import { clockFormatter, formatAge, formatDuration, formatReading, splitTemperature } from "./format.ts";
import { DOMAIN, WS_CHANNELS, type ChannelInfo, type ChannelsResult, type HomeAssistant } from "./hass.ts";
import { svgIcon } from "./icons.ts";
import { RequestWatch, newRequestId, type Answer, type Failure } from "./request.ts";
import { DAYS, changes, hhmm, localNow, stepAt, type Day, type Step } from "./schedule.ts";
import { STYLE } from "./styles.ts";
import { boostBlocked, boostMissing, healthOf, overriding, readChannel, statusOf, type ChannelView, type Mode } from "./view.ts";

/** How long a mode or target change may take to read back. */
const PENDING_MS = 15_000;
/** How long the node may take to answer a request by its id: it confirms a boost once the setpoint has held (about 20 s), with retries. */
const ANSWER_MS = 90_000;
const CONFIRMED: Answer = { failure: null };
const NO_ANSWER: Failure = { lead: "Not confirmed", detail: "the node didn't answer; check the receiver" };
const DAY_NAMES: Readonly<Record<Day, string>> = {
  monday: "Monday", tuesday: "Tuesday", wednesday: "Wednesday", thursday: "Thursday", friday: "Friday", saturday: "Saturday", sunday: "Sunday",
};
const COMMIT_MS = 700;
// This receiver boosts hot water for exactly an hour: it turned 30, 90 and 120 minutes into 60
// (ansible-home #112), and the node refuses less. One choice, so the picker starts with it chosen.
const BOOST_MINUTES: Readonly<Record<ChannelInfo["channel"], readonly number[]>> = { heating: [30, 60, 90, 120], hot_water: [60] };
const BOOST_TEMPERATURES = [20, 21, 22, 23] as const;

export interface CardConfig {
  readonly type: string;
  readonly device_id: string;
  readonly name?: string;
  readonly show_name?: boolean;
  /** The cylinder's ready temperature, for the gauge tick; the node doesn't publish it yet. */
  readonly ready_temperature?: number;
}

interface Pending {
  readonly key: string;
  /** The request's answer from the node's state, or null while it is still pending. */
  readonly answer: (view: ChannelView) => Answer | null;
  readonly timer: number;
}

interface Picker {
  temperatureC: number | null;
  minutes: number | null;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

export class NrhaChannelCard extends HTMLElement {
  static getStubConfig(): Partial<CardConfig> {
    return { device_id: "" };
  }

  readonly #root: ShadowRoot;
  #config: CardConfig | null = null;
  #hassObj: HomeAssistant | null = null;
  #channel: ChannelInfo | null = null;
  #resolving = false;
  #resolveError: string | null = null;
  #built = false;
  /** A target chosen on the dial or steppers but not yet confirmed by the node. */
  #draftTarget: number | null = null;
  #dragPointer: number | null = null;
  #dialDisabled = true;
  #pending: Pending | null = null;
  #failure: Failure | null = null;
  #picker: Picker | null = null;
  /** The day the open schedule panel shows; null while it is closed. */
  #scheduleDay: Day | null = null;
  #commitTimer: number | undefined;
  #clock: number | undefined;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }

  setConfig(config: CardConfig): void {
    if (typeof config.device_id !== "string" || config.device_id === "") {
      throw new Error("Choose a channel: device_id is required");
    }
    if (config.ready_temperature !== undefined && !(typeof config.ready_temperature === "number" && config.ready_temperature > 0)) {
      throw new Error("ready_temperature must be a temperature in °C");
    }
    if (this.#config && this.#config.device_id !== config.device_id) {
      this.#channel = null;
      this.#resolveError = null;
      this.#built = false;
    }
    this.#config = config;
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

  connectedCallback(): void {
    this.#clock = window.setInterval(() => { this.render(); }, 30_000);
  }

  disconnectedCallback(): void {
    window.clearInterval(this.#clock);
  }

  // ---------- data ----------

  private async resolve(): Promise<void> {
    const hass = this.#hassObj;
    const config = this.#config;
    if (!hass || !config) return;
    this.#resolving = true;
    try {
      const result = await hass.callWS<ChannelsResult>({ type: WS_CHANNELS });
      const channel = result.channels.find((c) => c.device_id === config.device_id);
      if (!channel) throw new Error("This channel isn't set up in the Node-RED Home Automation integration");
      this.#channel = channel;
      this.#built = false;
    } catch (error) {
      this.#resolveError = error instanceof Error ? error.message : String(error);
    } finally {
      this.#resolving = false;
      this.render();
    }
  }

  private view(): ChannelView | null {
    return this.#hassObj && this.#channel ? readChannel(this.#channel, this.#hassObj.states) : null;
  }

  private language(): string {
    return this.#hassObj?.locale?.language ?? this.#hassObj?.language ?? "en";
  }

  // ---------- requests (R2, R6) ----------

  private settlePending(): void {
    const view = this.view();
    const answer = this.#pending && view ? this.#pending.answer(view) : null;
    if (this.#pending && answer) {
      window.clearTimeout(this.#pending.timer);
      this.#pending = null;
      this.#failure = answer.failure;
    }
  }

  private async request(
    domain: string, service: string, data: Record<string, unknown>, key: string, answer: Pending["answer"], waitMs = PENDING_MS,
  ): Promise<void> {
    const hass = this.#hassObj;
    if (!hass || this.#pending) return;
    this.#failure = null;
    const timer = window.setTimeout(() => {
      this.#pending = null;
      this.#failure = NO_ANSWER;
      this.render();
    }, waitMs);
    this.#pending = { key, answer, timer };
    this.render();
    try {
      await hass.callService(domain, service, data);
    } catch (error) {
      window.clearTimeout(timer);
      this.dropPending(timer);
      this.#failure = { lead: "Not confirmed", detail: error instanceof Error ? error.message : String(error) };
      this.render();
    }
  }

  /** Forget a request, unless a later one has replaced it meanwhile. */
  private dropPending(timer: number): void {
    if (this.#pending?.timer === timer) this.#pending = null;
  }

  private setMode(mode: Mode): void {
    const id = this.#channel?.entities.mode_control;
    if (id === undefined) return;
    void this.request("select", "select_option", { entity_id: id, option: mode }, `mode-${mode}`, (v) => (v.mode === mode ? CONFIRMED : null));
  }

  private commitTarget(value: number): void {
    const id = this.#channel?.entities.target;
    this.#draftTarget = null;
    if (id === undefined) return;
    void this.request("number", "set_value", { entity_id: id, value }, "target", (v) => (v.targetC === value ? CONFIRMED : null));
  }

  private stepTarget(delta: number): void {
    const base = this.#draftTarget ?? this.view()?.targetC ?? null;
    if (base === null || this.#dialDisabled) return;
    const next = stepWithin(base, delta, TARGET_RANGE);
    this.#draftTarget = next;
    this.render();
    window.clearTimeout(this.#commitTimer);
    this.#commitTimer = window.setTimeout(() => { this.commitTarget(next); }, COMMIT_MS);
  }

  // ---------- boost picker (R3, R7) ----------

  private pickerMissing(): string | null | undefined {
    if (!this.#picker || !this.#channel) return undefined;
    return boostMissing(this.#channel.channel === "heating", this.#picker.temperatureC, this.#picker.minutes);
  }

  private openPicker(): void {
    this.#failure = null;
    this.#scheduleDay = null;
    const offered = this.#channel ? BOOST_MINUTES[this.#channel.channel] : [];
    this.#picker = { temperatureC: null, minutes: offered.length === 1 ? (offered[0] ?? null) : null };
    this.render();
    this.#root.querySelector<HTMLElement>(".picker .chip")?.focus();
  }

  private closePicker(): void {
    this.#picker = null;
    this.render();
    this.el(".act").focus();
  }

  private startBoost(): void {
    const config = this.#config;
    const picker = this.#picker;
    if (!config || !picker || picker.minutes === null || this.pickerMissing() !== null) return;
    const data: Record<string, unknown> = { device_id: config.device_id, minutes: picker.minutes };
    this.#picker = null;
    if (this.#channel?.channel === "heating") {
      // The node answers a heating boost by this id once the receiver has kept its setpoint.
      const watch = new RequestWatch(newRequestId());
      data["temperature"] = picker.temperatureC;
      data["request_id"] = watch.requestId;
      void this.request(DOMAIN, "boost", data, "boost", (v) => watch.answer(v.lastRequest), ANSWER_MS);
    } else {
      // The node takes a hot water boost as bare minutes, with no id to answer by (node 8.2).
      void this.request(DOMAIN, "boost", data, "boost", (v) => (v.boost ? CONFIRMED : null));
    }
    this.el(".act").focus();
  }

  private endBoost(): void {
    const config = this.#config;
    if (config) void this.request(DOMAIN, "end_boost", { device_id: config.device_id }, "boost", (v) => (v.boost ? null : CONFIRMED));
  }

  // ---------- schedule panel ----------

  private today(): Day {
    return localNow(new Date(), this.#hassObj?.config?.time_zone).day;
  }

  private toggleSchedule(): void {
    if (this.#scheduleDay !== null) {
      this.closeSchedule();
      return;
    }
    this.#scheduleDay = this.today();
    this.render();
    this.#root.querySelector<HTMLElement>(".day[aria-pressed=true]")?.focus();
  }

  private closeSchedule(): void {
    this.#scheduleDay = null;
    this.render();
    this.el(".sched").focus();
  }

  // ---------- DOM ----------

  /** The one element matching `selector`, checked to be of `kind` at run time. */
  private el(selector: string): HTMLElement;
  private el<T extends Element>(selector: string, kind: abstract new () => T): T;
  private el(selector: string, kind: abstract new () => Element = HTMLElement): Element {
    const found = this.#root.querySelector(selector);
    if (!(found instanceof kind)) throw new Error(`nrha-channel-card: missing ${selector}`);
    return found;
  }

  private build(channel: ChannelInfo): void {
    const heating = channel.channel === "heating";
    const labels = heating ? ["Schedule", "Heat", "Off"] : ["Schedule", "On", "Off"];
    const track = arcPath(0, 1);
    // A node that publishes no schedule gets no schedule button (R4: omitted at load, never removed later).
    const schedule = channel.entities.schedule !== undefined;
    this.#root.innerHTML = `<style>${STYLE}</style>
<div class="card" part="card">
  <div class="header${schedule ? " with-button" : ""}"><span class="name"></span><span class="health" role="img"><span class="dot"></span></span>${schedule
    ? `<button class="iconbtn sched" aria-label="Schedule" aria-expanded="false">${svgIcon("week")}${svgIcon("close")}</button>`
    : ""}</div>
  <div class="stage">
    <div class="gauge">
      <svg viewBox="0 0 ${VIEWBOX} ${VIEWBOX}">
        <path class="track" d="${track}"/>
        <path class="value"/>
        ${heating
          ? `<path class="hit" d="${track}"/><circle class="room" r="4" fill="var(--nrha-muted)" visibility="hidden"/>
             <circle class="handle-ring" r="17"/><circle class="handle" r="12" tabindex="0" role="slider" aria-label="Target temperature"
               aria-valuemin="${TARGET_RANGE.min}" aria-valuemax="${TARGET_RANGE.max}"/>`
          : `<line class="tick" stroke="var(--nrha-fg)" stroke-width="3" stroke-linecap="round" visibility="hidden"/>`}
      </svg>
      <div class="centre"><div class="action"></div><div class="big"></div><div class="sub"></div>${heating ? "" : '<div class="sub readyline"></div>'}</div>
    </div>
    ${heating
      ? '<div class="steps"><button class="round minus" aria-label="Lower the target">−</button><button class="round plus" aria-label="Raise the target">+</button></div>'
      : '<div class="readiness"></div>'}
    <div class="picker" hidden role="group" aria-label="Boost">
      ${heating
        ? `<div class="plabel" id="pt">Boost to</div>
      <div class="prow"><button class="round pminus" aria-label="Lower the boost temperature">−</button><span class="pval" aria-live="polite"></span><button class="round pplus" aria-label="Raise the boost temperature">+</button></div>
      <div class="chips" role="radiogroup" aria-labelledby="pt">${BOOST_TEMPERATURES.map((t) => `<button class="chip temp" role="radio" aria-checked="false" data-t="${t}">${t} °C</button>`).join("")}</div>`
        : ""}
      <div class="plabel" id="pd">${heating ? "For" : "Boost for"}</div>
      <div class="chips" role="radiogroup" aria-labelledby="pd">${BOOST_MINUTES[channel.channel].map((m) => `<button class="chip dur" role="radio" aria-checked="false" data-m="${m}">${formatDuration(m)}</button>`).join("")}</div>
      <div class="pactions"><button class="btn cancel">Cancel</button><button class="btn primary start"></button></div>
    </div>
    ${schedule
      ? `<div class="schedule" hidden role="region" aria-label="Schedule, read-only">
      <div class="plabel slabel"><span class="sday"></span><span class="sread"></span></div>
      <div class="week">
        <div class="days" role="group" aria-label="Day">${DAYS.map((d) => `<button class="day" aria-pressed="false" aria-label="${DAY_NAMES[d]}" data-day="${d}">${DAY_NAMES[d].charAt(0)}</button>`).join("")}</div>
        <div class="timeline" aria-hidden="true"><div class="segs"></div><div class="now"></div></div>
        <div class="ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
        <ol class="changes"></ol>
      </div>
      <div class="snote"></div>
    </div>`
      : ""}
  </div>
  <div class="status" role="status" aria-live="polite"><span class="stext"><b class="lead"></b><span class="rest"></span></span><button class="end" hidden></button></div>
  <div class="controls">
    <div class="modes" role="radiogroup" aria-label="Mode">
      <button class="mode schedule" role="radio" data-mode="auto" aria-label="${labels[0] ?? ""}">${svgIcon("schedule")}</button>
      <button class="mode heat" role="radio" data-mode="heat" aria-label="${labels[1] ?? ""}">${svgIcon(heating ? "heat" : "water")}</button>
      <button class="mode off" role="radio" data-mode="off" aria-label="${labels[2] ?? ""}">${svgIcon("off")}</button>
    </div>
    <button class="act">${svgIcon("boost")}<span class="alabel"></span></button>
  </div>
</div>`;
    this.wire(heating);
    this.#built = true;
  }

  private wire(heating: boolean): void {
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".mode")) {
      button.addEventListener("click", () => { this.setMode(button.dataset["mode"] as Mode); });
    }
    this.el(".modes").addEventListener("keydown", (event) => { this.modeKeys(event); });
    this.el(".act").addEventListener("click", () => {
      if (this.view()?.boost) this.endBoost();
      else if (this.#picker) this.closePicker();
      else this.openPicker();
    });
    this.el(".end").addEventListener("click", () => {
      if (this.el(".end").dataset["kind"] === "boost") this.endBoost();
      else this.setMode("auto");
    });
    this.el(".cancel").addEventListener("click", () => { this.closePicker(); });
    if (this.#root.querySelector(".sched")) {
      this.el(".sched").addEventListener("click", () => { this.toggleSchedule(); });
      this.el(".schedule").addEventListener("keydown", (event) => { if (event.key === "Escape") this.closeSchedule(); });
      for (const day of this.#root.querySelectorAll<HTMLButtonElement>(".day")) {
        day.addEventListener("click", () => { this.#scheduleDay = day.dataset["day"] as Day; this.render(); });
      }
    }
    this.el(".start").addEventListener("click", () => { this.startBoost(); });
    this.el(".picker").addEventListener("keydown", (event) => { if (event.key === "Escape") this.closePicker(); });
    for (const chip of this.#root.querySelectorAll<HTMLButtonElement>(".chip.dur")) {
      chip.addEventListener("click", () => { if (this.#picker) { this.#picker.minutes = Number(chip.dataset["m"]); this.render(); } });
    }
    for (const chip of this.#root.querySelectorAll<HTMLButtonElement>(".chip.temp")) {
      chip.addEventListener("click", () => { if (this.#picker) { this.#picker.temperatureC = Number(chip.dataset["t"]); this.render(); } });
    }
    if (!heating) return;
    const stepPicker = (delta: number): void => {
      if (this.#picker?.temperatureC == null) return;
      this.#picker.temperatureC = stepWithin(this.#picker.temperatureC, delta, TARGET_RANGE);
      this.render();
    };
    this.el(".pminus").addEventListener("click", () => { stepPicker(-0.5); });
    this.el(".pplus").addEventListener("click", () => { stepPicker(0.5); });
    this.el(".minus").addEventListener("click", () => { this.stepTarget(-0.5); });
    this.el(".plus").addEventListener("click", () => { this.stepTarget(0.5); });
    this.wireDial();
  }

  private modeKeys(event: KeyboardEvent): void {
    const buttons = [...this.#root.querySelectorAll<HTMLButtonElement>(".mode")];
    const index = buttons.indexOf(this.#root.activeElement as HTMLButtonElement);
    const delta = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
    if (index < 0 || delta === undefined) return;
    event.preventDefault();
    buttons[(index + delta + buttons.length) % buttons.length]?.focus();
  }

  private wireDial(): void {
    const svg = this.el(".gauge svg", SVGSVGElement);
    const handle = this.el(".handle", SVGCircleElement);
    const valueAt = (event: PointerEvent): number => {
      const box = svg.getBoundingClientRect();
      return valueAtPoint(((event.clientX - box.left) / box.width) * VIEWBOX, ((event.clientY - box.top) / box.height) * VIEWBOX, TARGET_RANGE);
    };
    svg.addEventListener("pointerdown", (event) => {
      const target = event.target as Element;
      if (this.#dialDisabled || !(target.classList.contains("handle") || target.classList.contains("hit"))) return;
      event.preventDefault();
      svg.setPointerCapture(event.pointerId);
      this.#dragPointer = event.pointerId;
      this.#draftTarget = valueAt(event);
      handle.focus({ preventScroll: true });
      this.render();
    });
    svg.addEventListener("pointermove", (event) => {
      if (this.#dragPointer !== event.pointerId) return;
      this.#draftTarget = valueAt(event);
      this.render();
    });
    const release = (event: PointerEvent): void => {
      if (this.#dragPointer !== event.pointerId) return;
      this.#dragPointer = null;
      const chosen = this.#draftTarget;
      if (chosen !== null && chosen !== this.view()?.targetC) this.commitTarget(chosen);
      else this.#draftTarget = null;
      this.render();
    };
    svg.addEventListener("pointerup", release);
    svg.addEventListener("pointercancel", release);
    handle.addEventListener("keydown", (event) => {
      const delta = ({ ArrowUp: 0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowLeft: -0.5, PageUp: 1, PageDown: -1 } as Record<string, number>)[event.key];
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const current = this.#draftTarget ?? this.view()?.targetC ?? TARGET_RANGE.min;
        this.stepTarget((event.key === "Home" ? TARGET_RANGE.min : TARGET_RANGE.max) - current);
        return;
      }
      if (delta === undefined) return;
      event.preventDefault();
      this.stepTarget(delta);
    });
  }

  // ---------- render ----------

  private render(): void {
    const config = this.#config;
    if (!config) return;
    if (!this.#hassObj || !this.#channel) {
      this.renderPlaceholder(config);
      return;
    }
    if (!this.#built) this.build(this.#channel);
    const view = readChannel(this.#channel, this.#hassObj.states);
    const now = new Date();
    this.renderHeader(config, view, now);
    if (view.heating) this.renderDial(view);
    else this.renderGauge(config, view, now);
    this.renderPicker(view.heating);
    this.renderSchedule(view, now);
    this.renderStatus(view, now);
    this.renderControls(view);
  }

  private renderHeader(config: CardConfig, view: ChannelView, now: Date): void {
    const name = this.el(".name");
    name.hidden = config.show_name === false;
    name.textContent = config.name ?? this.#channel?.title ?? "";
    // A dot, not text: its colour says whether the channel is reporting, its name and tooltip how long ago.
    const health = this.el(".health");
    const label = view.unavailable ? "Unavailable" : view.lastReported ? `Reported ${formatAge(view.lastReported, now)}` : "No report yet";
    health.className = `health ${healthOf(view)}`;
    health.setAttribute("aria-label", label);
    health.title = label;
  }

  private colour(view: ChannelView): string {
    if (view.unavailable || view.stale) return "var(--nrha-off)";
    if (view.boost || view.override?.kind === "boost") return "var(--nrha-boost)";
    if (view.mode === "off") return "var(--nrha-off)";
    if (!view.heating) return "var(--nrha-water)";
    if (view.targetC === null) return "var(--nrha-off)";
    if (view.mode === "heat" || view.override?.kind === "hold") return "var(--nrha-heat)";
    return "var(--nrha-schedule)";
  }

  private renderReadout(value: number | null, empty: string): void {
    const big = this.el(".big");
    if (value === null) {
      big.textContent = empty;
      return;
    }
    const { whole, tenths } = splitTemperature(value);
    big.innerHTML = `${whole}<span class="unit">.${tenths} °C</span>`;
  }

  private renderAction(view: ChannelView, idleLabel: string): void {
    const action = this.el(".action");
    // What the receiver is doing now, from Calling for heat. A boost is shown by the
    // status line and the End boost control: an accepted boost can still leave the relay idle.
    action.textContent = view.calling === null ? idleLabel : view.calling ? "Heating" : "Idle";
    action.className = `action${view.calling === true ? (view.boost ? " boost" : " on") : ""}`;
  }

  private renderDial(view: ChannelView): void {
    const off = view.mode === "off" || view.unavailable;
    const shown = this.#draftTarget ?? view.targetC;
    this.#dialDisabled = off || shown === null || this.#picker !== null;
    const colour = this.colour(view);
    const fraction = shown === null ? 0 : fractionOf(shown, TARGET_RANGE);
    const value = this.el(".value", SVGElement);
    value.setAttribute("stroke", colour);
    value.setAttribute("d", arcPath(0, fraction));
    // Empty, not "visible", so the open picker's hidden gauge hides these too.
    value.style.visibility = shown === null ? "hidden" : "";
    const [hx, hy] = pointAt(fraction);
    for (const circle of [this.el(".handle", SVGElement), this.el(".handle-ring", SVGElement)]) {
      circle.setAttribute("cx", String(hx));
      circle.setAttribute("cy", String(hy));
    }
    const handle = this.el(".handle", SVGElement);
    handle.setAttribute("stroke", colour);
    handle.style.visibility = shown === null ? "hidden" : "";
    handle.setAttribute("aria-valuenow", shown === null ? "" : String(shown));
    handle.setAttribute("aria-valuetext", shown === null ? "No target" : `${shown.toFixed(1)} degrees`);
    handle.setAttribute("aria-disabled", String(this.#dialDisabled));
    handle.setAttribute("tabindex", this.#dialDisabled ? "-1" : "0");
    const room = this.el(".room", SVGElement);
    if (view.roomC === null) room.setAttribute("visibility", "hidden");
    else {
      const [rx, ry] = pointAt(fractionOf(view.roomC, TARGET_RANGE));
      room.setAttribute("cx", String(rx));
      room.setAttribute("cy", String(ry));
      room.setAttribute("visibility", "inherit");
    }
    this.renderAction(view, off ? "Off" : "Target");
    this.renderReadout(shown, view.mode === "auto" && !off ? "Off" : "—");
    this.el(".sub").textContent = `Room ${formatReading(view.roomC)}`;
    const stepping = this.#dialDisabled || this.#pending?.key === "target";
    this.el(".minus", HTMLButtonElement).disabled = stepping;
    this.el(".plus", HTMLButtonElement).disabled = stepping;
  }

  private renderGauge(config: CardConfig, view: ChannelView, now: Date): void {
    const fraction = view.cylinderC === null ? 0 : fractionOf(view.cylinderC, CYLINDER_RANGE);
    const value = this.el(".value", SVGElement);
    value.setAttribute("stroke", this.colour(view));
    value.setAttribute("d", arcPath(0, fraction));
    value.style.visibility = view.cylinderC === null ? "hidden" : "";
    const tick = this.el(".tick", SVGElement);
    const ready = config.ready_temperature;
    if (ready === undefined) tick.setAttribute("visibility", "hidden");
    else {
      const at = fractionOf(ready, CYLINDER_RANGE);
      const [x1, y1] = pointAt(at, 97);
      const [x2, y2] = pointAt(at, 123);
      tick.setAttribute("x1", String(x1));
      tick.setAttribute("y1", String(y1));
      tick.setAttribute("x2", String(x2));
      tick.setAttribute("y2", String(y2));
      tick.setAttribute("visibility", "inherit");
    }
    this.renderAction(view, "Cylinder");
    this.renderReadout(view.cylinderC, "—");
    this.el(".sub").textContent = ready === undefined ? "Ready threshold not set" : `Ready at ${formatReading(ready)}`;
    const readyLine = this.el(".readyline");
    readyLine.textContent = view.ready === true ? "Ready" : view.ready === false ? "Not ready" : "Readiness —";
    readyLine.className = `sub readyline${view.ready === true ? " ready" : ""}`;
    const off = view.mode === "off" || view.unavailable;
    const clock = clockFormatter(this.language());
    this.el(".readiness").textContent =
      view.ready === true ? "Hot water is ready"
      : view.readyAt && !off && view.readyAt > now && (view.calling !== false || view.boost) ? `Ready about ${clock(view.readyAt)}`
      : view.ready === false ? "Not ready yet; no estimate"
      : "Readiness unknown";
  }

  private renderPicker(heating: boolean): void {
    const picker = this.#picker;
    // The picker and the schedule panel each cover the stage in place of the gauge (R3).
    const covered = picker !== null || this.#scheduleDay !== null;
    this.el(".picker").hidden = picker === null;
    this.el(".gauge").style.visibility = covered ? "hidden" : "visible";
    this.el(heating ? ".steps" : ".readiness").style.visibility = covered ? "hidden" : "visible";
    if (!picker) return;
    if (heating) {
      const t = picker.temperatureC;
      const pval = this.el(".pval");
      pval.textContent = t === null ? "Choose below" : `${t.toFixed(1)} °C`;
      pval.className = `pval${t === null ? " empty" : ""}`;
      this.el(".pminus", HTMLButtonElement).disabled = t === null || t <= TARGET_RANGE.min;
      this.el(".pplus", HTMLButtonElement).disabled = t === null || t >= TARGET_RANGE.max;
      for (const chip of this.#root.querySelectorAll<HTMLButtonElement>(".chip.temp")) {
        chip.setAttribute("aria-checked", String(Number(chip.dataset["t"]) === t));
      }
    }
    for (const chip of this.#root.querySelectorAll<HTMLButtonElement>(".chip.dur")) {
      chip.setAttribute("aria-checked", String(Number(chip.dataset["m"]) === picker.minutes));
    }
    const missing = this.pickerMissing() ?? null;
    const start = this.el(".start", HTMLButtonElement);
    start.disabled = missing !== null;
    start.textContent = missing !== null
      ? missing === "a temperature and a duration" ? "Choose both" : `Choose ${missing}`
      : `Start ${heating && picker.temperatureC !== null ? `${picker.temperatureC.toFixed(1)} °C · ` : ""}${formatDuration(picker.minutes ?? 0)}`;
    start.setAttribute("aria-description", missing !== null ? `Choose ${missing} first` : "Sends the boost");
  }

  private renderSchedule(view: ChannelView, now: Date): void {
    const button = this.#root.querySelector<HTMLButtonElement>(".sched");
    if (!button) return;
    const shown = this.#scheduleDay;
    const panel = this.el(".schedule");
    panel.hidden = shown === null;
    button.classList.toggle("open", shown !== null);
    button.setAttribute("aria-expanded", String(shown !== null));
    button.setAttribute("aria-label", shown === null ? "Show the schedule" : "Close the schedule");
    button.disabled = this.#picker !== null;
    button.setAttribute("aria-description", this.#picker ? "Close the boost picker first" : "");
    if (shown === null) return;
    const week = view.week;
    const note = this.el(".snote");
    this.el(".week").hidden = week.kind !== "week";
    note.hidden = week.kind === "week";
    this.el(".sday").textContent = week.kind === "week" ? DAY_NAMES[shown] : "Schedule";
    this.el(".sread").textContent = week.kind === "week" && week.readAt
      ? `Read ${formatAge(week.readAt, now)} · edit on the thermostat`
      : "Edit on the wall thermostat";
    if (week.kind !== "week") {
      note.textContent = week.kind === "unread"
        ? "The receiver's schedule hasn't been read yet. It appears here once the node publishes it."
        : "The node's schedule isn't in a form this card reads. Check the node and integration versions.";
      return;
    }
    const local = localNow(now, this.#hassObj?.config?.time_zone);
    for (const day of this.#root.querySelectorAll<HTMLButtonElement>(".day")) {
      day.setAttribute("aria-pressed", String(day.dataset["day"] === shown));
      day.classList.toggle("today", day.dataset["day"] === local.day);
    }
    const isToday = shown === local.day;
    const steps = changes(week.days[shown]);
    const colour = view.heating ? "var(--nrha-schedule)" : "var(--nrha-water)";
    this.el(".segs").innerHTML = steps.map((step, i) => {
      if (step.off) return "";
      const end = steps[i + 1]?.minute ?? 1440;
      return `<i style="left:${(step.minute / 1440) * 100}%;width:${((end - step.minute) / 1440) * 100}%;background:${colour}"></i>`;
    }).join("");
    const marker = this.el(".now");
    marker.hidden = !isToday;
    marker.style.left = `${(local.minute / 1440) * 100}%`;
    // A day's 00:00 step that only carries the previous day on isn't a change of its own.
    const before = week.days[DAYS[(DAYS.indexOf(shown) + 6) % 7] ?? shown].at(-1);
    const first = steps[0];
    const listed = first && before && first.off === before.off && first.setpointC === before.setpointC ? steps.slice(1) : steps;
    const current = isToday ? steps[stepAt(steps, local.minute)] : undefined;
    const following = current === undefined ? undefined : steps[steps.indexOf(current) + 1];
    const value = (step: Step): string => (step.off ? "Off" : step.setpointC === null ? "On" : `${step.setpointC} °C`);
    const row = (step: Step, time: string, tag: string): string =>
      `<li class="change${tag === "now" ? " current" : ""}"><span class="t">${time}</span>`
      + `<span class="sw" style="background:${step.off ? "var(--nrha-off)" : colour}"></span>${escapeHtml(value(step))}<span class="tag">${tag}</span></li>`;
    const list = this.el(".changes");
    list.innerHTML = first !== undefined && listed.length === 0
      ? row(first, "", "all day")
      : listed.map((step) => row(step, hhmm(step.minute), step === current ? "now" : step === following ? "next" : "")).join("");
    const currentRow = list.querySelector<HTMLElement>(".current");
    if (currentRow) list.scrollTop = Math.max(0, currentRow.offsetTop - list.offsetTop - 2);
  }

  private renderStatus(view: ChannelView, now: Date): void {
    const status = statusOf(view, {
      now,
      clock: clockFormatter(this.language()),
      failure: this.#failure,
      pickerMissing: this.pickerMissing(),
    });
    this.el(".lead").textContent = status.lead;
    this.el(".rest").textContent = status.rest;
    this.el(".status").className = `status${status.warn ? " warn" : ""}`;
    const end = this.el(".end");
    end.hidden = status.endable === null;
    if (status.endable !== null) {
      end.textContent = "✕ End";
      end.dataset["kind"] = status.endable;
      end.setAttribute("aria-label", status.endable === "boost" ? "End the boost" : "End the hold and return to the schedule");
    }
  }

  private renderControls(view: ChannelView): void {
    const under = overriding(view);
    for (const button of this.#root.querySelectorAll<HTMLButtonElement>(".mode")) {
      const mode = button.dataset["mode"];
      const selected = view.mode === mode;
      button.setAttribute("aria-checked", String(selected && !under));
      button.classList.toggle("underlying", selected && under);
      button.classList.toggle("pending", this.#pending?.key === `mode-${mode ?? ""}`);
      button.disabled = view.unavailable || this.#picker !== null;
      button.tabIndex = selected || (view.mode === null && mode === "auto") ? 0 : -1;
      button.setAttribute("aria-description",
        view.unavailable ? "Unavailable: the channel isn't reporting" : this.#picker ? "Close the boost picker first" : "");
    }
    const act = this.el(".act", HTMLButtonElement);
    const blocked = boostBlocked(view);
    act.classList.toggle("running", view.boost);
    act.classList.toggle("pending", this.#pending?.key === "boost");
    act.setAttribute("aria-expanded", String(this.#picker !== null));
    act.disabled = blocked !== null;
    act.setAttribute("aria-description", blocked ?? "");
    this.el(".alabel").textContent = view.boost
      ? `End boost${view.boostMinutesLeft !== null ? ` · ${formatDuration(view.boostMinutesLeft)} left` : ""}`
      : this.#picker ? "Close boost" : "Boost";
  }

  private renderPlaceholder(config: CardConfig): void {
    const title = config.name ?? "Node-RED Home Automation";
    this.#root.innerHTML = `<style>${STYLE}</style><div class="card"><div class="header"><span class="name">${escapeHtml(title)}</span></div>
<div class="stage placeholder"></div></div>`;
    this.el(".placeholder").textContent = this.#resolveError ?? "Loading…";
    this.#built = false;
  }
}
