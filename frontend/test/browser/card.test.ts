// Renders the built bundle in Chromium against a mock `hass` and checks the UX
// guide's layout and interaction rules for the heating and hot water card.

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { BUNDLE, CHROME, SHOTS, helpers } from "./support.ts";

const { boxes, smallTargets, click: shadowClick, state: shadowState } = helpers("nrha-channel-card");

type Kind = "heating" | "hot_water";
type StateMap = Record<string, string | [string, Record<string, unknown>]>;

const ROLES = [
  "mode_control", "target", "boost", "boost_minutes_left", "reporting", "next_schedule_change", "room_temperature",
  "calling", "override", "cylinder_temperature", "ready", "ready_at", "last_reported", "end_boost", "last_request", "schedule",
];

/** Installed in the page: a card bound to a mock hass whose states the test swaps. */
function harness(kind: Kind, width: number, bundle: string, fixedNow: string | null): string {
  const entities = Object.fromEntries(ROLES.map((r) => [r, `x.${kind}_${r}`]));
  // A fixed clock, for checks that depend on the time of day.
  const clock = fixedNow === null ? "" : `const fixed = Date.parse("${fixedNow}");
  window.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(fixed); } static now() { return fixed; } };`;
  return `<!doctype html><html><head><script>${clock}</script><style>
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
    window.hass = window.card.hass = { states, locale: { language: "en-GB" }, config: { time_zone: "Europe/London" },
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

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
// The receiver's week as node 8.2 published it: six transitions a day, two of them repeats.
const HEAT_DAY = [
  { from: "00:00", off: true, setpointC: null }, { from: "06:30", off: false, setpointC: 20 }, { from: "08:30", off: true, setpointC: null },
  { from: "12:00", off: true, setpointC: null }, { from: "14:00", off: true, setpointC: null }, { from: "16:30", off: false, setpointC: 20 },
  { from: "22:00", off: true, setpointC: null },
];
const WATER_DAY = [
  { from: "00:00", off: true, setpointC: null }, { from: "06:30", off: false, setpointC: null }, { from: "08:30", off: true, setpointC: null },
  { from: "16:00", off: false, setpointC: null }, { from: "21:30", off: true, setpointC: null },
];
const scheduleState = (day: unknown[]): [string, Record<string, unknown>] =>
  [minutesFromNow(-90), { source: "receiver", days: DAYS.map((d) => ({ day: d, steps: day })) }];

const HEATING: Record<string, StateMap> = {
  schedule: { mode_control: "auto", target: "19", room_temperature: "18.4", calling: "on", last_reported: minutesFromNow(-2), next_schedule_change: minutesFromNow(90) },
  offPeriod: { mode_control: "auto", target: "None", room_temperature: "17.9", calling: "off", last_reported: minutesFromNow(-2), next_schedule_change: minutesFromNow(120) },
  heat: { mode_control: "heat", target: "21.5", room_temperature: "20.1", calling: "on", last_reported: minutesFromNow(-1) },
  off: { mode_control: "off", target: "None", room_temperature: "16.2", calling: "off", last_reported: minutesFromNow(-1) },
  boost: { mode_control: "auto", target: "22", boost: "on", boost_minutes_left: "45", calling: "on", last_reported: minutesFromNow(-1) },
  hold: { mode_control: "heat", target: "18", override: ["hold", { target_c: 18, ends_at: minutesFromNow(60), then_mode: "auto", then_target_c: null }], last_reported: minutesFromNow(-1) },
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

/** What the harness page defines on window. */
declare global {
  interface Window {
    setStates(states: StateMap): void;
    card: HTMLElement & { hass: Record<string, unknown> };
    /** The last mock hass handed to the card; the card exposes no getter. */
    hass: Record<string, unknown>;
  }
}

/** Each region shows something: no blank stage, status or header (R10). */
async function emptyRegions(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
    const empty: string[] = [];
    if (!root.querySelector(".status")!.textContent.trim()) empty.push("status");
    if (!root.querySelector(".health")!.getAttribute("aria-label")) empty.push("header");
    const picker = root.querySelector<HTMLElement>(".picker")!;
    if (picker.hidden && !root.querySelector(".big")!.textContent.trim()) empty.push("stage");
    return empty;
  });
}

/** The actions the card called, each request id checked for shape and replaced by "<id>". */
async function calls(page: Page): Promise<{ domain: string; service: string; data: Record<string, unknown> }[]> {
  const made = await page.evaluate("window.calls") as { domain: string; service: string; data: Record<string, unknown> }[];
  return made.map((call) => {
    assert.match(String(call.data["request_id"]), /^nrha-[0-9a-f]{24}$/, `${call.service} carries a request id`);
    return { ...call, data: { ...call.data, request_id: "<id>" } };
  });
}

let browser: Browser;
let bundle: string;

before(async () => {
  bundle = await readFile(BUNDLE, "utf8");
  await mkdir(SHOTS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
});
after(async () => { await browser.close(); });

async function open(kind: Kind, width: number, states: StateMap, fixedNow: string | null = null): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: width + 32, height: 560 });
  await page.setContent(harness(kind, width, bundle, fixedNow));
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
          // Each mode, selected or not, fills its whole slot in the row (a shared class name once shifted Schedule).
          const slots = await page.evaluate(() => {
            const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
            const row = root.querySelector(".modes")!.getBoundingClientRect();
            return [...root.querySelectorAll(".mode")].map((m) => { const r = m.getBoundingClientRect(); return r.top === row.top && r.height === row.height; });
          });
          assert.deepEqual(slots, [true, true, true], `${name}: a mode doesn't fill its slot`);
          // °C stands directly over the tenths, not beside them.
          const unit = await page.evaluate(() => {
            const big = document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".big")!;
            const deg = big.querySelector(".deg")?.getBoundingClientRect();
            const frac = big.querySelector(".frac")?.getBoundingClientRect();
            return deg && frac ? { over: deg.left >= frac.left - 1 && deg.right <= frac.right + 1, above: deg.top < frac.top } : null;
          });
          if (unit) assert.deepEqual(unit, { over: true, above: true }, `${name}: °C isn't over the tenths`);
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

      it("opens the schedule panel in place of the gauge without moving anything or overflowing (R1, R3, R5)", async () => {
        const states = { ...Object.values(scenarios)[0]!, schedule: scheduleState(kind === "heating" ? HEAT_DAY : WATER_DAY) };
        const page = await open(kind, width, states, "2026-12-24T13:20:00Z");
        await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
        const baseline = await boxes(page);
        await shadowClick(page, ".sched");
        assert.deepEqual(await boxes(page), baseline, "the schedule panel moved a region");
        const layout = await page.evaluate(() => {
          const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
          const panel = root.querySelector<HTMLElement>(".sched-panel")!;
          const list = root.querySelector<HTMLElement>(".changes")!;
          return {
            overflow: panel.scrollHeight - panel.clientHeight,
            listHidden: list.scrollHeight - list.clientHeight,
            showing: [...root.querySelectorAll(".gauge *, .steps, .readiness")].filter((el) => getComputedStyle(el).visibility === "visible").length,
          };
        });
        assert.deepEqual(layout, { overflow: 0, listHidden: 0, showing: 0 });
        assert.deepEqual(await smallTargets(page), []);
        await page.screenshot({ path: `${SHOTS}/${kind}-${width}-schedule.png` });
        await page.evaluate(() => { document.body.classList.add("dark"); });
        await page.screenshot({ path: `${SHOTS}/${kind}-${width}-schedule-dark.png` });
        await setStates(page, { ...states, schedule: "unknown" });
        assert.deepEqual(await boxes(page), baseline, "the unread note moved a region");
        await page.screenshot({ path: `${SHOTS}/${kind}-${width}-schedule-unread.png` });
        await page.close();
      });
    });
  }
}

describe("readout", () => {
  it("puts the heating and hot water readings at the same height", async () => {
    for (const width of [320, 600]) {
      const measure = async (kind: Kind, states: StateMap) => {
        const page = await open(kind, width, states);
        const at = await page.evaluate(() => {
          const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
          const stage = root.querySelector(".stage")!.getBoundingClientRect();
          return root.querySelector(".big")!.getBoundingClientRect().top - stage.top;
        });
        await page.close();
        return at;
      };
      const heating = await measure("heating", HEATING["heat"]!);
      const water = await measure("hot_water", HOT_WATER["ready"]!);
      assert.equal(water, heating, `${width} px: the readings sit at different heights`);
    }
  });

  it("says once, below the dial, whether the hot water is ready and when it should be", async () => {
    const page = await open("hot_water", 320, HOT_WATER["ready"]!);
    const read = () => page.evaluate(() => {
      const root = document.querySelector("nrha-channel-card")!.shadowRoot!;
      const line = root.querySelector(".readiness")!;
      return { text: line.textContent, ready: line.classList.contains("ready"), centre: root.querySelector(".centre")!.textContent };
    });
    const seen: Record<string, { text: string; ready: boolean; centre: string }> = {};
    for (const name of ["ready", "heating", "off", "unknown"]) {
      await setStates(page, HOT_WATER[name]!);
      seen[name] = await read();
    }
    assert.deepEqual({ text: seen["ready"]!.text, ready: seen["ready"]!.ready }, { text: "Ready", ready: true });
    assert.match(seen["heating"]!.text, /^Not ready · about \d{2}:\d{2}$/);
    assert.equal(seen["heating"]!.ready, false);
    assert.equal(seen["off"]!.text, "Not ready · no estimate");
    assert.equal(seen["unknown"]!.text, "Readiness unknown");
    for (const [name, s] of Object.entries(seen)) assert.doesNotMatch(s.centre, /ready$/i, `${name}: readiness repeated in the dial`);
    await page.close();
  });
});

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
    assert.deepEqual(await calls(page), [
      { domain: "node_red_home_automation", service: "boost", data: { device_id: "dev", minutes: 90, temperature: 22.5, request_id: "<id>" } },
    ]);
    await page.close();
  });

  it("waits for the node's answer to its own request id, not for Boost to turn on (R6)", async () => {
    const page = await open("heating", 390, HEATING["schedule"]!);
    const pending = () => page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector(".act")!.classList.contains("pending"));
    const boost = async (): Promise<string> => {
      await shadowClick(page, ".act");
      await shadowClick(page, ".chip.temp[data-t='21']");
      await shadowClick(page, ".chip.dur[data-m='30']");
      await shadowClick(page, ".start");
      const calls = await page.evaluate("window.calls") as { data: { request_id: string } }[];
      return calls.at(-1)!.data.request_id;
    };
    const id = await boost();
    const answer = (requestId: string, outcome: string, reason: string | null = null): StateMap =>
      ({ ...HEATING["boost"]!, last_request: [outcome, { requestId, outcome, reason }] });
    await setStates(page, answer("nrha-someone-else", "confirmed"));
    assert.equal(await pending(), true, "Boost turning on, or another request's answer, doesn't confirm this one");
    await setStates(page, answer(id, "sending"));
    assert.equal(await pending(), true);
    await setStates(page, answer(id, "confirmed"));
    assert.equal(await pending(), false);
    assert.match((await shadowState(page, ".stext")).text, /^Boost 22 °C until/);

    await setStates(page, HEATING["schedule"]!);
    const second = await boost();
    assert.notEqual(second, id);
    await setStates(page, { ...HEATING["schedule"]!, last_request: ["failed", { requestId: second, outcome: "failed", reason: "setpoint-not-kept" }] });
    assert.equal(await pending(), false);
    assert.equal((await shadowState(page, ".stext")).text, "Failed · the receiver didn't keep the temperature");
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
    assert.deepEqual(await calls(page), [
      { domain: "node_red_home_automation", service: "boost", data: { device_id: "dev", minutes: 60, request_id: "<id>" } },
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
    assert.deepEqual(await calls(page), [
      { domain: "node_red_home_automation", service: "end_boost", data: { device_id: "dev", request_id: "<id>" } },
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

describe("schedule panel", () => {
  const week = { ...HEATING["offPeriod"]!, schedule: scheduleState(HEAT_DAY) };
  const rows = (page: Page) => page.evaluate(() => [...document.querySelector("nrha-channel-card")!.shadowRoot!.querySelectorAll(".change")]
    .map((li) => [...li.childNodes].map((c) => c.textContent?.trim() ?? "").filter(Boolean).join(" ") + (li.classList.contains("current") ? " *" : "")));
  const marker = (page: Page) => page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".now")!.hidden);

  it("opens on today in the receiver's time zone, listing each change once with what is in force now and next", async () => {
    const page = await open("heating", 390, week, "2026-12-24T13:20:00Z");
    await shadowClick(page, ".sched");
    assert.equal((await shadowState(page, ".day[aria-pressed=true]")).text, "T");
    assert.equal((await shadowState(page, ".sday")).text, "Thursday");
    // 00:00 Off only carries Wednesday's 22:00 Off on, and 12:00 and 14:00 repeat 08:30.
    assert.deepEqual(await rows(page), ["06:30 20 °C", "08:30 Off now *", "16:30 20 °C next", "22:00 Off"]);
    assert.equal(await marker(page), false);
    await shadowClick(page, ".day[data-day='saturday']");
    assert.deepEqual(await rows(page), ["06:30 20 °C", "08:30 Off", "16:30 20 °C", "22:00 Off"], "another day has no now or next");
    assert.equal(await marker(page), true);
    await page.close();
  });

  it("shows nothing as in force before the day's first change, when yesterday's last step still holds", async () => {
    const page = await open("heating", 390, week, "2026-12-24T03:00:00Z");
    await shadowClick(page, ".sched");
    assert.deepEqual(await rows(page), ["06:30 20 °C next", "08:30 Off", "16:30 20 °C", "22:00 Off"]);
    await page.close();
  });

  it("swaps with the boost picker, closes with Escape and returns focus to its button", async () => {
    const page = await open("heating", 390, week, "2026-12-24T13:20:00Z");
    await shadowClick(page, ".sched");
    await shadowClick(page, ".act");
    const hidden = () => page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".sched-panel")!.hidden);
    assert.equal(await hidden(), true, "Boost replaces the schedule panel");
    assert.equal((await shadowState(page, ".sched")).disabled, true, "the schedule waits until the picker is closed");
    await shadowClick(page, ".cancel");
    await shadowClick(page, ".sched");
    await page.keyboard.press("Escape");
    assert.equal(await hidden(), true);
    assert.equal(await page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.activeElement?.classList.contains("sched")), true);
    await page.close();
  });

  it("says when the node hasn't read the schedule rather than drawing an empty week", async () => {
    const page = await open("hot_water", 390, { ...HOT_WATER["ready"]!, schedule: "unknown" });
    await shadowClick(page, ".sched");
    assert.match((await shadowState(page, ".snote")).text, /hasn't been read yet/);
    assert.equal(await page.evaluate(() => document.querySelector("nrha-channel-card")!.shadowRoot!.querySelector<HTMLElement>(".week")!.hidden), true);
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
    assert.deepEqual(await calls(page), [
      { domain: "node_red_home_automation", service: "set_target", data: { device_id: "dev", temperature: 19.5, request_id: "<id>" } },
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
