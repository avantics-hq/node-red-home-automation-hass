// nrha-summary-card: a compact, read-only line per heating and hot water channel
// for an overview dashboard, opening the full channel cards on tap. Built to
// docs/ux-guide.html; what each line says comes from ./view.ts, the same rules
// as the channel card, so the two never disagree.

import { clockFormatter, escapeHtml, formatReading } from "./format.ts";
import { WS_CHANNELS, type ChannelInfo, type ChannelsResult, type HomeAssistant } from "./hass.ts";
import { svgIcon } from "./icons.ts";
import { BASE_STYLE } from "./styles.ts";
import { readChannel, readinessOf, statusOf, type ChannelView } from "./view.ts";

export interface SummaryCardConfig {
  readonly type: string;
  /** Where a tap goes, e.g. /dashboard-home/heating-and-hot-water; without it the card is display only. */
  readonly navigation_path?: string;
  /** Which channels, in order; by default the first heating and the first hot water channel. */
  readonly device_ids?: readonly string[];
  readonly name?: string;
  readonly show_name?: boolean;
}

const STYLE = `${BASE_STYLE}
.card{min-height:0}
.card.link{cursor:pointer}
.card.link:focus-visible{outline:2px solid var(--nrha-focus);outline-offset:-2px}
.chev{width:20px;height:20px;fill:var(--nrha-muted);flex:none;margin-left:auto}
.rows{list-style:none;margin:0;padding:2px 0;flex:1;display:flex;flex-direction:column;justify-content:center}
/* Name and reading share the first line; the status sentence gets the whole second line, so a phone keeps its time. */
.row{height:56px;flex:none;display:grid;grid-template-columns:36px minmax(0,1fr) 136px;grid-template-rows:20px 18px;column-gap:12px;row-gap:2px;align-content:center;padding:0 14px}
.badge{grid-row:1/span 2;align-self:center;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:var(--nrha-ctl);color:var(--nrha-muted)}
.badge.heat{color:var(--nrha-heat)}.badge.water{color:var(--nrha-water)}.badge.boost{color:var(--nrha-boost)}.badge.off{color:var(--nrha-off)}
.title{grid-column:2;font-size:14px;font-weight:500;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.reading{grid-column:3;display:flex;align-items:baseline;justify-content:flex-end;gap:6px;white-space:nowrap;overflow:hidden}
.line{grid-column:2/span 2;font-size:13px;line-height:18px;color:var(--nrha-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.line b{font-weight:600;color:var(--nrha-fg)}.line.warn b{color:var(--nrha-warn)}.line.fail b{color:var(--nrha-error)}
.value{font-size:16px;font-weight:500;line-height:20px;font-variant-numeric:tabular-nums}
.caption{font-size:12px;line-height:16px;color:var(--nrha-muted)}.caption.ready{color:var(--nrha-schedule);font-weight:600}
.placeholder{flex:1;display:grid;place-items:center;padding:0 14px;text-align:center;color:var(--nrha-muted);font-size:13px}
`;

const CHEVRON = `<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6-1.4-1.4 4.6-4.6-4.6-4.6L9 6Z"/></svg>`;

export class NrhaSummaryCard extends HTMLElement {
  static getStubConfig(): Partial<SummaryCardConfig> {
    return { navigation_path: "" };
  }

  readonly #root: ShadowRoot;
  #config: SummaryCardConfig | null = null;
  #hassObj: HomeAssistant | null = null;
  #channels: readonly ChannelInfo[] | null = null;
  #resolving = false;
  #resolveError: string | null = null;
  #built = false;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }

  setConfig(config: SummaryCardConfig): void {
    const path = config.navigation_path;
    if (path !== undefined && path !== "" && (typeof path !== "string" || !path.startsWith("/"))) {
      throw new Error("navigation_path: a dashboard path starting with /, e.g. /dashboard-home/heating-and-hot-water");
    }
    if (config.device_ids !== undefined && (!Array.isArray(config.device_ids) || config.device_ids.length === 0 || config.device_ids.length > 2
      || !config.device_ids.every((id) => typeof id === "string" && id !== ""))) {
      throw new Error("device_ids: one or two heating or hot water devices");
    }
    this.#config = config;
    this.#channels = null;
    this.#resolveError = null;
    this.#built = false;
    this.render();
  }

  set hass(hass: HomeAssistant) {
    this.#hassObj = hass;
    if (!this.#channels && !this.#resolving && this.#resolveError === null) void this.resolve();
    this.render();
  }

  private showName(): boolean {
    return this.#config?.show_name !== false;
  }

  /** Masonry rows of 50 px. */
  getCardSize(): number {
    return this.showName() ? 4 : 3;
  }

  /** Sections: full width, a fixed height (R1): a header and two lines, or two lines. */
  getGridOptions(): Record<string, number> {
    const rows = this.showName() ? 3 : 2;
    return { columns: 12, rows, min_columns: 6, min_rows: rows, max_rows: rows };
  }

  private async resolve(): Promise<void> {
    const hass = this.#hassObj;
    const config = this.#config;
    if (!hass || !config) return;
    this.#resolving = true;
    try {
      const all = (await hass.callWS<ChannelsResult>({ type: WS_CHANNELS })).channels;
      const chosen = config.device_ids
        ? config.device_ids.map((id) => {
            const channel = all.find((c) => c.device_id === id);
            if (!channel) throw new Error(`Device ${id} isn't set up in the Node-RED Home Automation integration`);
            if (channel.channel === "theatre") throw new Error("This card shows heating and hot water; use the theatre card for a theatre");
            return channel;
          })
        : (["heating", "hot_water"] as const).flatMap((kind) => all.filter((c) => c.channel === kind).slice(0, 1));
      if (chosen.length === 0) throw new Error("No heating or hot water channel is set up in the Node-RED Home Automation integration");
      this.#channels = chosen;
      this.#built = false;
    } catch (error) {
      this.#resolveError = error instanceof Error ? error.message : String(error);
    } finally {
      this.#resolving = false;
      this.render();
    }
  }

  private navigate(): void {
    const path = this.#config?.navigation_path;
    if (!path) return;
    window.history.pushState(null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  private build(config: SummaryCardConfig, channels: readonly ChannelInfo[] | null): void {
    const link = Boolean(config.navigation_path);
    const name = escapeHtml(config.name ?? "Heating & hot water");
    const header = this.showName() ? `<div class="header"><span class="name">${name}</span>${link ? CHEVRON : ""}</div>` : "";
    const body = channels === null
      ? `<div class="placeholder"></div>`
      : `<ul class="rows">${channels.map((c, i) => `<li class="row" data-index="${i}">
  <span class="badge">${svgIcon(c.channel === "heating" ? "heat" : "water")}</span>
  <span class="title">${escapeHtml(c.channel === "heating" ? "Heating" : "Hot water")}</span>
  <span class="reading"><span class="caption"></span><span class="value"></span></span>
  <span class="line"><b></b><span class="rest"></span></span></li>`).join("")}</ul>`;
    this.#root.innerHTML = `<style>${STYLE}</style><div class="card${link ? " link" : ""}"${link ? ` role="link" tabindex="0"` : ""}>${header}${body}</div>`;
    const card = this.#root.querySelector<HTMLElement>(".card");
    if (card && link) {
      card.addEventListener("click", () => { this.navigate(); });
      card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.navigate();
        }
      });
    }
    this.#built = channels !== null;
  }

  private render(): void {
    const config = this.#config;
    if (!config) return;
    const hass = this.#hassObj;
    const channels = this.#channels;
    if (!hass || !channels || this.#resolveError !== null) {
      if (this.#built || !this.#root.querySelector(".placeholder")) this.build(config, null);
      const placeholder = this.#root.querySelector<HTMLElement>(".placeholder");
      if (placeholder) placeholder.textContent = this.#resolveError ?? "Loading…";
      return;
    }
    if (!this.#built) this.build(config, channels);
    const now = new Date();
    const clock = clockFormatter(hass.locale?.language ?? hass.language ?? "en");
    const spoken: string[] = [];
    channels.forEach((channel, index) => {
      const row = this.#root.querySelector<HTMLElement>(`.row[data-index="${index}"]`);
      if (!row) return;
      const view = readChannel(channel, hass.states);
      const line = this.lineOf(view, now, clock);
      const reading = this.readingOf(view, now, clock);
      const lineEl = row.querySelector<HTMLElement>(".line");
      const lead = row.querySelector<HTMLElement>(".line b");
      const rest = row.querySelector<HTMLElement>(".rest");
      const value = row.querySelector<HTMLElement>(".value");
      const caption = row.querySelector<HTMLElement>(".caption");
      const badge = row.querySelector<HTMLElement>(".badge");
      if (!lineEl || !lead || !rest || !value || !caption || !badge) return;
      lead.textContent = line.lead;
      rest.textContent = line.rest;
      lineEl.className = `line${line.tone === "plain" ? "" : ` ${line.tone}`}`;
      lineEl.title = `${line.lead}${line.rest}`;
      value.textContent = reading.value;
      caption.textContent = reading.caption;
      caption.classList.toggle("ready", reading.ready);
      badge.className = `badge ${this.toneOf(view)}`;
      const title = view.heating ? "Heating" : "Hot water";
      row.setAttribute("aria-label", `${title}: ${line.lead}${line.rest}. ${reading.spoken}`);
      spoken.push(`${title}: ${line.lead}${line.rest}`);
    });
    const card = this.#root.querySelector<HTMLElement>(".card");
    if (card && config.navigation_path) card.setAttribute("aria-label", `${config.name ?? "Heating & hot water"}. ${spoken.join(". ")}. Open the full controls`);
  }

  /** The channel card's status line; hot water adds when it should be ready, when the node estimates it. */
  private lineOf(view: ChannelView, now: Date, clock: (d: Date) => string): { lead: string; rest: string; tone: "plain" | "warn" | "fail" } {
    const status = statusOf(view, { now, clock, failure: null, pickerMissing: undefined });
    const tone = view.unavailable ? "fail" : status.warn ? "warn" : "plain";
    if (view.heating || status.warn) return { lead: status.lead, rest: status.rest, tone };
    const readiness = readinessOf(view, now, clock);
    const estimate = readiness.startsWith("Not ready · about ") ? ` · ready about ${readiness.slice("Not ready · about ".length)}` : "";
    return { lead: status.lead, rest: `${status.rest}${estimate}`, tone };
  }

  /** One reading per line: the room for heating, the cylinder and whether it's ready for hot water. */
  private readingOf(view: ChannelView, now: Date, clock: (d: Date) => string): { value: string; caption: string; ready: boolean; spoken: string } {
    if (view.heating) {
      const value = view.unavailable ? "—" : formatReading(view.roomC);
      return { value, caption: "Room", ready: false, spoken: `Room ${value}` };
    }
    const value = view.unavailable ? "—" : formatReading(view.cylinderC);
    const caption = view.unavailable || view.ready === null ? "Cylinder" : view.ready ? "Ready" : "Not ready";
    return { value, caption, ready: !view.unavailable && view.ready === true, spoken: `Cylinder ${value}, ${view.unavailable ? "readiness unknown" : readinessOf(view, now, clock)}` };
  }

  /** The badge's colour: boosting, heating now, off or unavailable, otherwise plain. */
  private toneOf(view: ChannelView): string {
    if (view.unavailable || view.mode === "off") return "off";
    if (view.boost || view.override?.kind === "boost" || view.override?.kind === "hold") return "boost";
    if (view.calling === true) return view.heating ? "heat" : "water";
    return "";
  }
}
