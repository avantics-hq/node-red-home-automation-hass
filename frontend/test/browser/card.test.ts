// Renders the built bundle in Chromium against a mock `hass` and checks the UX
// guide's layout and interaction rules. Set CHROME_PATH to a Chromium binary;
// screenshots go to $NRHA_SHOTS (default /tmp/nrha-card-shots).

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";

const BUNDLE = new URL("../../../custom_components/node_red_home_automation/frontend/nrha-channel-card.js", import.meta.url);
const SHOTS = process.env["NRHA_SHOTS"] ?? "/tmp/nrha-card-shots";
const CHROME = process.env["CHROME_PATH"] ?? "/usr/sbin/chromium";
const REGIONS = [".card", ".header", ".stage", ".status", ".controls"] as const;

type Kind = "heating" | "hot_water";
type StateMap = Record<string, string | [string, Record<string, unknown>]>;

const ROLES = [
  "mode_control", "target", "boost", "boost_minutes_left", "reporting", "next_schedule_change", "room_temperature",
  "calling", "override", "cylinder_temperature", "ready", "ready_at", "last_reported", "end_boost",
];

/** Installed in the page: a card bound to a mock hass whose states the test swaps. */
function harness(kind: Kind, width: number, bundle: string): string {
  const entities = Object.fromEntries(ROLES.map((r) => [r, `x.${kind}_${r}`]));
  return `<!doctype html><html><head><style>
  body{margin:0;padding:16px;background:#f2f2f2;font-family:sans-serif}
  body.dark{background:#111;--primary-text-color:#e1e1e1;--secondary-text-color:#9b9b9b;--card-background-color:#1c1c1c;--divider-color:rgba(255,255,255,.12)}
  #host{width:${width}px;height:520px}
  </style></head><body><div id="host"></div>
  <script type="module">${bundle}
  const channel = { entry_id: "e", title: "${kind === "heating" ? "Heating" : "Hot water"}", device_id: "dev",
    channel: "${kind}", base_topic: "home/house/x", entities: ${JSON.stringify(entities)} };
  window.calls = [];
  window.setStates = (map) => {
    const states = {};
    for (const [role, value] of Object.entries(map)) {
      const [state, attributes] = Array.isArray(value) ? value : [value, {}];
      const id = "x.${kind}_" + role;
      states[id] = { entity_id: id, state, attributes, last_changed: "", last_updated: "" };
    }
    window.hass = window.card.hass = { states, locale: { language: "en-GB" },
      callWS: async () => ({ channels: [channel] }),
      callService: async (domain, service, data) => { window.calls.push({ domain, service, data }); } };
  };
  const card = document.createElement("nrha-channel-card");
  // Home Assistant sets these on every card; a card field of the same name broke the heating dial.
  card.preview = false;
  card.layout = "grid";
  card.setConfig({ type: "custom:nrha-channel-card", device_id: "dev", ready_temperature: 55 });
  document.getElementById("host").append(card);
  window.card = card;
  </script></body></html>`;
}

const minutesFromNow = (m: number): string => new Date(Date.now() + m * 60_000).toISOString();

const HEATING: Record<string, StateMap> = {
  schedule: { mode_control: "auto", target: "19", room_temperature: "18.4", calling: "on", last_reported: minutesFromNow(-2), next_schedule_change: minutesFromNow(90) },
  offPeriod: { mode_control: "auto", target: "None", room_temperature: "17.9", calling: "off", last_reported: minutesFromNow(-2), next_schedule_change: minutesFromNow(120) },
  heat: { mode_control: "heat", target: "21.5", room_temperature: "20.1", calling: "on", last_reported: minutesFromNow(-1) },
  off: { mode_control: "off", target: "None", room_temperature: "16.2", calling: "off", last_reported: minutesFromNow(-1) },
  boost: { mode_control: "auto", target: "22", boost: "on", boost_minutes_left: "45", calling: "on", last_reported: minutesFromNow(-1) },
  hold: { mode_control: "heat", target: "18", override: ["hold", { target_c: 18, ends_at: minutesFromNow(60) }], last_reported: minutesFromNow(-1) },
  stale: { mode_control: "auto", target: "19", reporting: "on", last_reported: minutesFromNow(-300) },
  unavailable: { mode_control: "unavailable" },
};

const HOT_WATER: Record<string, StateMap> = {
  ready: { mode_control: "auto", cylinder_temperature: "58.2", ready: "on", last_reported: minutesFromNow(-3) },
  heating: { mode_control: "heat", cylinder_temperature: "41.0", ready: "off", calling: "on", ready_at: minutesFromNow(25), last_reported: minutesFromNow(-1) },
  boost: { mode_control: "auto", cylinder_temperature: "44.5", ready: "off", boost: "on", boost_minutes_left: "30", last_reported: minutesFromNow(-1) },
  off: { mode_control: "off", cylinder_temperature: "35.0", ready: "off", last_reported: minutesFromNow(-1) },
  unknown: { mode_control: "auto" },
  unavailable: { mode_control: "unavailable" },
};

interface Box { x: number; y: number; width: number; height: number }

/** What the harness page defines on window. */
declare global {
  interface Window {
    setStates(states: StateMap): void;
    card: HTMLElement & { hass: Record<string, unknown> };
    /** The last mock hass handed to the card; the card exposes no getter. */
    hass: Record<string, unknown>;
  }
}

async function boxes(page: Page): Promise<Record<string, Box>> {
  return page.evaluate((selectors) => {
    const root = (document.querySelector("nrha-channel-card") as HTMLElement & { shadowRoot: ShadowRoot }).shadowRoot;
    return Object.fromEntries(selectors.map((s) => {
      const r = root.querySelector(s)!.getBoundingClientRect();
      return [s, { x: r.x, y: r.y, width: r.width, height: r.height }];
    }));
  }, [...REGIONS]);
}

/** Each region shows something: no blank stage, status or header (R10). */
async function emptyRegions(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
    const empty: string[] = [];
    if (!root.querySelector(".status")!.textContent.trim()) empty.push("status");
    if (!root.querySelector(".age")!.textContent.trim()) empty.push("header");
    const picker = root.querySelector<HTMLElement>(".picker")!;
    if (picker.hidden && !root.querySelector(".big")!.textContent.trim()) empty.push("stage");
    return empty;
  });
}

/** Visible controls smaller than 40 px; the status End control extends its hit area with ::after. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
    return [...root.querySelectorAll<HTMLElement>("button, [role=slider]")].flatMap((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || getComputedStyle(el).visibility === "hidden") return [];
      const after = getComputedStyle(el, "::after");
      const extra = after.content !== "none" ? -2 * parseFloat(after.top) : 0;
      const size = el.getAttribute("role") === "slider" ? 44 : Math.min(r.width, r.height + extra);
      return size >= 40 ? [] : [`${el.className || el.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`];
    });
  });
}

async function shadowClick(page: Page, selector: string): Promise<void> {
  await page.evaluate((s) => { document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(s)!.click(); }, selector);
}

async function shadowState(page: Page, selector: string): Promise<{ disabled: boolean; text: string; hidden: boolean }> {
  return page.evaluate((s) => {
    const el = document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLButtonElement>(s)!;
    return { disabled: el.disabled, text: el.textContent.trim(), hidden: el.hidden === true };
  }, selector);
}

let browser: Browser;
let bundle: string;

before(async () => {
  bundle = await readFile(BUNDLE, "utf8");
  await mkdir(SHOTS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
});
after(async () => { await browser.close(); });

async function open(kind: Kind, width: number, states: StateMap): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: width + 32, height: 560 });
  await page.setContent(harness(kind, width, bundle));
  await page.evaluate((s) => { window.setStates(s); }, states);
  await page.waitForFunction(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".controls") !== null);
  return page;
}

async function setStates(page: Page, states: StateMap): Promise<void> {
  await page.evaluate((s) => { window.setStates(s); }, states);
}

for (const [kind, scenarios] of [["heating", HEATING], ["hot_water", HOT_WATER]] as const) {
  for (const width of [320, 600]) {
    describe(`${kind} at ${width} px`, () => {
      it("keeps every region in the same place in every state and with the picker open (R1, R2, R3)", async () => {
        const entries = Object.entries(scenarios);
        const page = await open(kind, width, entries[0]![1]);
        // No colour transitions, so each screenshot shows its state rather than a blend.
        await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        const baseline = await boxes(page);
        const card = baseline[".card"]!;
        const controls = baseline[".controls"]!;
        assert.ok(card.y + card.height - (controls.y + controls.height) <= 2, "slack space below the controls");
        const problems: string[] = [];
        for (const [name, states] of entries) {
          await setStates(page, states);
          assert.deepEqual(await boxes(page), baseline, `${name} moved a region`);
          problems.push(...(await emptyRegions(page)).map((r) => `${name}: empty ${r}`));
          problems.push(...(await smallTargets(page)).map((t) => `${name}: small ${t}`));
          await page.screenshot({ path: `${SHOTS}/${kind}-${width}-${name}.png` });
        }
        await setStates(page, entries[0]![1]);
        await shadowClick(page, ".act");
        assert.deepEqual(await boxes(page), baseline, "the picker moved a region");
        const overflow = await page.evaluate(() => {
          const p = document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".picker")!;
          return p.scrollHeight - p.clientHeight;
        });
        assert.ok(overflow <= 0, `the picker overflows the stage by ${overflow} px`);
        const showing = await page.evaluate(() => [...document.querySelector("nrha-channel-card")!.shadowRoot!
          .querySelectorAll(".gauge *, .steps, .readiness")].filter((el) => getComputedStyle(el).visibility === "visible").map((el) => el.getAttribute("class")));
        assert.deepEqual(showing, [], "the gauge shows through the picker");
        problems.push(...(await smallTargets(page)).map((t) => `picker: small ${t}`));
        await page.screenshot({ path: `${SHOTS}/${kind}-${width}-picker.png` });
        await page.evaluate(() => { document.body.classList.add("dark"); });
        await page.screenshot({ path: `${SHOTS}/${kind}-${width}-picker-dark.png` });
        assert.deepEqual(problems, []);
        await page.close();
      });
    });
  }
}

describe("boost picker", () => {
  it("sends a heating boost only once both a temperature and a duration are chosen", async () => {
    const page = await open("heating", 390, HEATING["schedule"]!);
    await shadowClick(page, ".act");
    assert.equal((await shadowState(page, ".start")).disabled, true);
    await shadowClick(page, ".start");
    await shadowClick(page, ".chip.temp[data-t='22']");
    assert.deepEqual(await shadowState(page, ".start"), { disabled: true, text: "Choose a duration", hidden: false });
    await shadowClick(page, ".start");
    await shadowClick(page, ".pplus");
    await shadowClick(page, ".chip.dur[data-m='90']");
    assert.equal((await shadowState(page, ".start")).text, "Start 22.5 °C · 1 h 30");
    assert.deepEqual(await page.evaluate("window.calls"), []);
    await shadowClick(page, ".start");
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "node_red_home_automation", service: "boost", data: { device_id: "dev", minutes: 90, temperature: 22.5 } },
    ]);
    await page.close();
  });

  it("offers hot water its one hour, already chosen, and sends a duration only", async () => {
    const page = await open("hot_water", 390, HOT_WATER["ready"]!);
    await shadowClick(page, ".act");
    const offered = await page.evaluate(() => [...document.querySelector("nrha-channel-card")!.shadowRoot!
      .querySelectorAll<HTMLElement>(".chip.dur")].map((chip) => `${chip.dataset["m"]}:${chip.getAttribute("aria-checked")}`));
    assert.deepEqual(offered, ["60:true"], "the receiver boosts hot water for exactly an hour");
    assert.deepEqual(await shadowState(page, ".start"), { disabled: false, text: "Start 1 h", hidden: false });
    await shadowClick(page, ".start");
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "node_red_home_automation", service: "boost", data: { device_id: "dev", minutes: 60 } },
    ]);
    await page.close();
  });

  it("says Idle during a boost the receiver isn't heating for, and Heating once it calls", async () => {
    const page = await open("heating", 390, { ...HEATING["boost"]!, calling: "off" });
    const action = () => shadowState(page, ".action");
    assert.equal((await action()).text, "Idle");
    await setStates(page, { ...HEATING["boost"]!, calling: "on" });
    assert.equal((await action()).text, "Heating");
    await page.close();
  });

  it("keeps Boost in place but disabled while off, and offers End while boosting (R4)", async () => {
    const page = await open("heating", 390, HEATING["off"]!);
    assert.equal((await shadowState(page, ".act")).disabled, true);
    await setStates(page, HEATING["boost"]!);
    const end = await shadowState(page, ".end");
    assert.equal(end.hidden, false);
    await shadowClick(page, ".act");
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "node_red_home_automation", service: "end_boost", data: { device_id: "dev" } },
    ]);
    await page.close();
  });

  it("reports a refused request in the status line rather than failing silently", async () => {
    const page = await open("heating", 390, HEATING["schedule"]!);
    await page.evaluate(() => {
      window.card.hass = { ...window.hass, callService: () => Promise.reject(new Error("MQTT is not connected")) };
    });
    await shadowClick(page, ".mode.off");
    await page.waitForFunction(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".status")!.textContent.includes("MQTT"));
    assert.match((await shadowState(page, ".status")).text, /^Not confirmed · MQTT is not connected$/);
    await page.close();
  });
});

describe("keyboard and motion", () => {
  it("moves between modes with arrow keys, adjusts the dial from the keyboard and closes the picker with Escape", async () => {
    const page = await open("heating", 390, HEATING["schedule"]!);
    const active = () => page.evaluate(() => {
      const el = document.querySelector("nrha-channel-card")!.shadowRoot!.activeElement as HTMLElement | null;
      return el?.getAttribute("aria-label") ?? el?.className ?? null;
    });
    await page.evaluate(() => { document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".mode.schedule")!.focus(); });
    await page.keyboard.press("ArrowRight");
    assert.equal(await active(), "Heat");
    await page.evaluate(() => { document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<SVGElement>(".handle")!.focus(); });
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".handle")!.getAttribute("aria-valuenow")), "19.5");
    await page.waitForFunction("window.calls.length === 1", { timeout: 3000 });
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "number", service: "set_value", data: { entity_id: "x.heating_target", value: 19.5 } },
    ]);
    await shadowClick(page, ".act");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".picker")!.hidden), true);
    await page.close();
  });

  it("stops animation when the user asks for reduced motion", async () => {
    const page = await open("heating", 390, HEATING["schedule"]!);
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await shadowClick(page, ".mode.heat");
    const animation = await page.evaluate(() => {
      const el = document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".mode.heat")!;
      return getComputedStyle(el, "::before").animationName;
    });
    assert.equal(animation, "none");
    await page.close();
  });
});
