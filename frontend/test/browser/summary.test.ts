// Renders the built bundle's summary card in Chromium against a mock `hass`
// holding a heating and a hot water channel, and checks that it fits its fixed
// size, says what the channel card says, and opens the full controls.

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { BUNDLE, CHROME, SHOTS } from "./support.ts";

const TAG = "nrha-summary-card";
const ROLES = ["mode_control", "target", "boost", "boost_minutes_left", "reporting", "next_schedule_change", "room_temperature",
  "calling", "override", "cylinder_temperature", "ready", "ready_at", "last_reported"];
type Value = string | [string, Record<string, unknown>];
type Channel = Record<string, Value>;

/** Sections rows: 56 px each with 8 px gaps. */
const height = (rows: number): number => rows * 56 + (rows - 1) * 8;

function harness(width: number, rows: number, config: Record<string, unknown>, bundle: string): string {
  const channel = (kind: string, title: string) => ({ entry_id: kind, title, device_id: `dev-${kind}`, channel: kind, base_topic: `home/house/${kind}`,
    entities: Object.fromEntries(ROLES.map((r) => [r, `x.${kind}_${r}`])) });
  return `<!doctype html><html><head><style>
  body{margin:0;padding:16px;background:#f2f2f2;font-family:sans-serif}
  body.dark{background:#111;--primary-text-color:#e1e1e1;--secondary-text-color:#9b9b9b;--card-background-color:#1c1c1c;--divider-color:rgba(255,255,255,.12)}
  #host{width:${width}px;height:${height(rows)}px}
  </style></head><body><div id="host"></div>
  <script type="module">${bundle}
  const channels = [${JSON.stringify(channel("theatre", "Theatre"))}, ${JSON.stringify(channel("hot_water", "Hot water"))}, ${JSON.stringify(channel("heating", "Heating"))}];
  // What Home Assistant receives: each hass-action event's detail. The card must never navigate itself.
  window.actions = [];
  window.selfNavigated = 0;
  window.addEventListener("hass-action", (event) => { window.actions.push(event.detail); });
  window.addEventListener("location-changed", () => { window.selfNavigated += 1; });
  history.pushState = () => { window.selfNavigated += 1; };
  window.setStates = (both) => {
    const states = {};
    for (const [kind, map] of Object.entries(both)) for (const [role, value] of Object.entries(map)) {
      const [state, attributes] = Array.isArray(value) ? value : [value, {}];
      const id = "x." + kind + "_" + role;
      states[id] = { entity_id: id, state, attributes, last_changed: "", last_updated: "" };
    }
    window.card.hass = { states, locale: { language: "en-GB" }, config: { time_zone: "Europe/London" },
      callWS: async () => ({ channels }), callService: async () => { throw new Error("the summary card sends nothing"); } };
  };
  const card = document.createElement("${TAG}");
  card.setConfig(${JSON.stringify({ type: `custom:${TAG}`, ...config })});
  document.getElementById("host").append(card);
  window.card = card;
  </script></body></html>`;
}

const minutesFromNow = (m: number): string => new Date(Date.now() + m * 60_000).toISOString();
const clock = (iso: string): string => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

const NEXT = minutesFromNow(95);
const READY_AT = minutesFromNow(25);
const ENDS = minutesFromNow(40);
const heating = (values: Channel): Channel => ({ mode_control: "auto", target: "19", room_temperature: "21.6", calling: "off", reporting: "off",
  last_reported: minutesFromNow(-2), next_schedule_change: NEXT, boost: "off", override: ["schedule", { target_c: null, ends_at: null, then_mode: null, then_target_c: null }], ...values });
const water = (values: Channel): Channel => ({ mode_control: "auto", cylinder_temperature: "59.1", ready: "on", calling: "off", reporting: "off",
  last_reported: minutesFromNow(-3), boost: "off", override: ["schedule", { target_c: null, ends_at: null, then_mode: null, then_target_c: null }], ...values });

/** Each state the request names, with what each line must say. */
const SCENARIOS: Record<string, { states: { heating: Channel; hot_water: Channel }; heating: string; water: string }> = {
  scheduleOff: {
    states: { heating: heating({ target: "unknown" }), hot_water: water({}) },
    heating: `Off by schedule · next ${clock(NEXT)}`, water: "Schedule",
  },
  scheduleOn: {
    states: { heating: heating({ calling: "on" }), hot_water: water({ ready: "off", calling: "on", ready_at: READY_AT }) },
    heating: `Schedule 19 °C · next ${clock(NEXT)}`, water: `Schedule · ready about ${clock(READY_AT)}`,
  },
  boost: {
    states: {
      heating: heating({ mode_control: "heat", target: "22", boost: "on", calling: "on", override: ["boost", { target_c: 22, ends_at: ENDS, then_mode: "auto", then_target_c: null }] }),
      hot_water: water({ mode_control: "heat", boost: "on", ready: "off", calling: "on", override: ["boost", { target_c: null, ends_at: ENDS, then_mode: "auto", then_target_c: null }] }),
    },
    heating: `Boost 22 °C until ${clock(ENDS)} · then schedule`, water: `Boost until ${clock(ENDS)} · then schedule`,
  },
  hold: {
    states: { heating: heating({ mode_control: "heat", target: "18", override: ["hold", { target_c: 18, ends_at: ENDS, then_mode: "auto", then_target_c: null }] }), hot_water: water({ mode_control: "off", ready: "off" }) },
    heating: `Hold 18 °C until ${clock(ENDS)} · then schedule`, water: "Off · hot water won't come on",
  },
  stale: {
    states: { heating: heating({ reporting: "on" }), hot_water: water({ reporting: "on" }) },
    heating: "No recent report · readings may be out of date", water: "No recent report · readings may be out of date",
  },
  noReport: {
    states: { heating: heating({ last_reported: "unknown", room_temperature: "unknown" }), hot_water: water({ last_reported: "unknown", cylinder_temperature: "unknown", ready: "unknown" }) },
    heating: "No report yet · waiting for the heating receiver", water: "No report yet · waiting for the hot water receiver",
  },
  unavailable: {
    states: { heating: Object.fromEntries(ROLES.map((r) => [r, "unavailable"])), hot_water: Object.fromEntries(ROLES.map((r) => [r, "unavailable"])) },
    heating: "Unavailable · the heating channel isn't reporting to Home Assistant", water: "Unavailable · the hot water channel isn't reporting to Home Assistant",
  },
};

let browser: Browser;
let bundle: string;

before(async () => {
  bundle = await readFile(BUNDLE, "utf8");
  await mkdir(SHOTS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
});
after(async () => { await browser.close(); });

async function open(width: number, rows: number, config: Record<string, unknown>, states = SCENARIOS["scheduleOff"]!.states): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: width + 32, height: height(rows) + 32 });
  await page.setContent(harness(width, rows, config, bundle));
  await page.evaluate((s) => { window.setStates(s); }, states);
  await page.waitForFunction((t) => document.querySelector(t)!.shadowRoot!.querySelector(".rows") !== null, {}, TAG);
  return page;
}

async function setStates(page: Page, states: { heating: Channel; hot_water: Channel }): Promise<void> {
  await page.evaluate((s) => { window.setStates(s); }, states);
}

/** What the card shows: each line's title, sentence, reading and caption; its region boxes; and whether anything spills. */
const read = (page: Page) => page.evaluate((t) => {
  const root = document.querySelector(t)!.shadowRoot!;
  const box = (el: Element) => { const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; };
  const card = root.querySelector<HTMLElement>(".card")!;
  return {
    rows: [...root.querySelectorAll(".row")].map((row) => ({
      title: row.querySelector(".title")!.textContent,
      line: row.querySelector<HTMLElement>(".line")!.title,
      value: row.querySelector(".value")!.textContent,
      caption: row.querySelector(".caption")!.textContent,
    })),
    boxes: [card, ...root.querySelectorAll(".header, .row, .badge, .reading")].map(box),
    overflow: card.scrollHeight - card.clientHeight,
    host: document.querySelector("#host")!.getBoundingClientRect().height,
  };
}, TAG);

declare global {
  interface Window {
    setStates(states: unknown): void;
    actions: { config: Record<string, unknown>; action: string }[];
    selfNavigated: number;
  }
}

for (const width of [320, 600]) {
  describe(`summary at ${width} px`, () => {
    for (const [rows, config] of [[3, { tap_action: { action: "navigate", navigation_path: "/dashboard-home/heating-and-hot-water" } }], [2, { show_name: false }]] as const) {
      it(`says what the channel card says in every state, in a fixed ${rows}-row card with nothing spilling or empty (R1, R5, R6)`, async () => {
        const page = await open(width, rows, config);
        const baseline = await read(page);
        assert.equal(baseline.rows.length, 2);
        assert.deepEqual(baseline.rows.map((r) => r.title), ["Heating", "Hot water"], "heating first, then hot water; never the theatre");
        const problems: string[] = [];
        for (const [name, scenario] of Object.entries(SCENARIOS)) {
          await setStates(page, scenario.states);
          const shown = await read(page);
          if (JSON.stringify(shown.boxes) !== JSON.stringify(baseline.boxes)) problems.push(`${name}: a region moved`);
          if (shown.overflow > 0) problems.push(`${name}: spills by ${shown.overflow} px`);
          assert.equal(shown.rows[0]!.line, scenario.heating, `${name}: heating`);
          assert.equal(shown.rows[1]!.line, scenario.water, `${name}: hot water`);
          for (const row of shown.rows) if (!row.value || !row.caption) problems.push(`${name}: ${row.title} has an empty reading`);
          await page.screenshot({ path: `${SHOTS}/summary-${width}-${rows}-${name}.png` });
        }
        await page.evaluate(() => { document.body.classList.add("dark"); });
        await setStates(page, SCENARIOS["boost"]!.states);
        await page.screenshot({ path: `${SHOTS}/summary-${width}-${rows}-boost-dark.png` });
        assert.deepEqual(problems, []);
        await page.close();
      });
    }
  });
}

describe("summary card", () => {
  it("shows the room for heating and the cylinder with its readiness for hot water, and dashes when unavailable", async () => {
    const page = await open(390, 3, {});
    assert.deepEqual((await read(page)).rows.map((r) => [r.value, r.caption]), [["21.6 °C", "Room"], ["59.1 °C", "Ready"]]);
    await setStates(page, SCENARIOS["unavailable"]!.states);
    assert.deepEqual((await read(page)).rows.map((r) => [r.value, r.caption]), [["—", "Room"], ["—", "Cylinder"]]);
    await page.close();
  });

  // Real time on purpose: hold (500 ms) and double tap (250 ms) are timing gestures, and these
  // checks press a real pointer in Chromium, where the card's timers run on the page's own clock.
  /** Press the card with a real pointer for `ms`, at its centre. */
  const press = async (page: Page, ms: number): Promise<void> => {
    const box = await page.evaluate((t) => { const r = document.querySelector(t)!.shadowRoot!.querySelector(".card")!.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, TAG);
    await page.mouse.move(box.x, box.y);
    await page.mouse.down();
    await new Promise((r) => setTimeout(r, ms));
    await page.mouse.up();
  };
  const settle = () => new Promise((r) => setTimeout(r, 400));

  it("hands each configured press to Home Assistant as hass-action, and never navigates itself (R14)", async () => {
    const tap = { action: "navigate", navigation_path: "/dashboard-home/heating-and-hot-water" };
    const hold = { action: "more-info" };
    const page = await open(390, 3, { tap_action: tap, hold_action: hold });
    await press(page, 50);
    await settle();
    await press(page, 700);
    await settle();
    await page.evaluate((t) => { document.querySelector(t)!.shadowRoot!.querySelector<HTMLElement>(".card")!.focus(); }, TAG);
    await page.keyboard.press("Enter");
    const config = { tap_action: tap, hold_action: hold };
    assert.deepEqual(await page.evaluate(() => window.actions), [{ config, action: "tap" }, { config, action: "hold" }, { config, action: "tap" }]);
    assert.equal(await page.evaluate(() => window.selfNavigated), 0);
    const label = await page.evaluate((t) => document.querySelector(t)!.shadowRoot!.querySelector(".card")!.getAttribute("aria-label"), TAG);
    assert.match(label ?? "", /^Heating & hot water\. Heating: Off by schedule · next \d\d:\d\d\. Hot water: Schedule$/);
    await page.close();
  });

  it("tells a double tap from two taps only when a double tap action is configured", async () => {
    const page = await open(390, 3, { tap_action: { action: "navigate", navigation_path: "/a" }, double_tap_action: { action: "navigate", navigation_path: "/b" } });
    await press(page, 30);
    await new Promise((r) => setTimeout(r, 80));
    await press(page, 30);
    await settle();
    await press(page, 30);
    await settle();
    assert.deepEqual(await page.evaluate(() => window.actions.map((a) => a.action)), ["double_tap", "tap"]);
    await page.close();
  });

  it("does nothing for a press with no action, or action none: no role, no focus stop, no event (R14)", async () => {
    for (const config of [{}, { tap_action: { action: "none" } }]) {
      const page = await open(390, 3, config);
      await press(page, 50);
      await press(page, 700);
      await settle();
      assert.deepEqual(await page.evaluate(() => window.actions), [], JSON.stringify(config));
      assert.deepEqual(await page.evaluate((t) => { const c = document.querySelector(t)!.shadowRoot!.querySelector(".card")!; return [c.getAttribute("role"), c.getAttribute("tabindex")]; }, TAG), [null, null]);
      await page.close();
    }
  });

  it("refuses its old navigation_path, malformed actions, and device ids that aren't one or two", async () => {
    const page = await open(390, 3, {});
    const refused = await page.evaluate((t) => [{ navigation_path: "/x" }, { tap_action: "navigate" }, { hold_action: {} }, { device_ids: [] }, { device_ids: ["a", "b", "c"] }].map((extra) => {
      const card = document.createElement(t) as HTMLElement & { setConfig(config: object): void };
      try { card.setConfig({ type: `custom:${t}`, ...extra }); return "accepted"; } catch (error) { return (error as Error).message; }
    }), TAG);
    assert.match(refused[0]!, /navigation_path is no longer used: set tap_action/);
    assert.match(refused[1]!, /^tap_action:/);
    assert.match(refused[2]!, /^hold_action:/);
    assert.match(refused[3]!, /device_ids/);
    assert.match(refused[4]!, /device_ids/);
    await page.close();
  });
});
