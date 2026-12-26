// Renders the built bundle's theatre card in Chromium against a mock `hass` and
// checks the UX guide's layout and interaction rules.

import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { BUNDLE, CHROME, SHOTS, helpers } from "./support.ts";

const TAG = "nrha-theatre-card";
const { boxes, smallTargets, click, state } = helpers(TAG);
const ROLES = ["activity", "current", "phase", "availability", "failure", "display_health", "avr_health", "source_health", "lighting_health", "backlighting_health"];
const OPTIONS = ["off", "tv_shield", "tv_ps5", "projector_shield", "projector_ps5"];
/** The select's activities attribute, as node 8.3.0 publishes the lounge theatre's profiles. */
const ACTIVITIES = {
  off: { display: "off", source: null, avrSource: null },
  tv_shield: { display: "tv", source: "shield", avrSource: "shield" },
  tv_ps5: { display: "tv", source: "playstation", avrSource: "playstation" },
  projector_shield: { display: "projector", source: "shield", avrSource: "shield" },
  projector_ps5: { display: "projector", source: "playstation", avrSource: "playstation" },
};

type StateMap = Record<string, string | [string, Record<string, unknown>]>;

function harness(width: number, bundle: string): string {
  const entities = Object.fromEntries(ROLES.map((r) => [r, `x.lounge_theatre_${r}`]));
  return `<!doctype html><html><head><style>
  body{margin:0;padding:16px;background:#f2f2f2;font-family:sans-serif}
  body.dark{background:#111;--primary-text-color:#e1e1e1;--secondary-text-color:#9b9b9b;--card-background-color:#1c1c1c;--divider-color:rgba(255,255,255,.12)}
  #host{width:${width}px;height:520px}
  </style></head><body><div id="host"></div>
  <script type="module">${bundle}
  const channel = { entry_id: "e", title: "Theatre", device_id: "dev", channel: "theatre", base_topic: null, entities: ${JSON.stringify(entities)} };
  window.calls = [];
  window.setStates = (map) => {
    const states = {};
    for (const [role, value] of Object.entries(map)) {
      const [s, attributes] = Array.isArray(value) ? value : [value, {}];
      const id = "x.lounge_theatre_" + role;
      states[id] = { entity_id: id, state: s, attributes, last_changed: "", last_updated: "" };
    }
    window.card.hass = { states, locale: { language: "en-GB" }, config: { time_zone: "Europe/London" },
      callWS: async () => ({ channels: [channel] }),
      callService: async (domain, service, data) => { window.calls.push({ domain, service, data }); } };
  };
  const card = document.createElement("${TAG}");
  card.setConfig({ type: "custom:${TAG}", device_id: "dev", labels: { playstation: "PS5" } });
  document.getElementById("host").append(card);
  window.card = card;
  </script></body></html>`;
}

const select = (activity: string): [string, Record<string, unknown>] => [activity, { options: OPTIONS, activities: ACTIVITIES }];
const phase = (name: string, degraded: unknown[] = [], startedAt: string | null = "2026-12-24T18:00:00Z", completedAt: string | null = "2026-12-24T18:00:29Z") =>
  [name, { startedAt, completedAt, degraded }] as [string, Record<string, unknown>];
const healthy = { display_health: "ready", avr_health: "ready", source_health: "ready", lighting_health: "ready", backlighting_health: "ready" };

const SCENARIOS: Record<string, StateMap> = {
  ready: { activity: select("tv_shield"), current: "tv_shield", phase: phase("ready"), availability: "available", failure: "", ...healthy },
  switching: { activity: select("projector_ps5"), current: "tv_shield", phase: phase("transitioning", [], "2026-12-24T18:00:00Z", null), availability: "unknown", failure: "",
    ...healthy, display_health: "transitioning", source_health: "confirming" },
  degraded: { activity: select("projector_ps5"), current: "projector_ps5", phase: phase("ready", [{ target: "lighting", reason: "stale" }]), availability: "degraded", failure: "", ...healthy },
  failed: { activity: select("projector_ps5"), current: "unknown", phase: phase("failed"), availability: "unavailable", failure: "no-response",
    ...healthy, source_health: ["failed", { failure: { reason: "no-response" } }] },
  manual: { activity: select("tv_shield"), current: "tv_shield", phase: phase("manual_override"), availability: "degraded", failure: "",
    ...healthy, avr_health: ["ready", { classification: "manual_override" }] },
  off: { activity: select("off"), current: "off", phase: phase("ready"), availability: "available", failure: "", ...healthy },
  unavailable: Object.fromEntries(ROLES.map((r) => [r, "unavailable"])),
};

let browser: Browser;
let bundle: string;

before(async () => {
  bundle = await readFile(BUNDLE, "utf8");
  await mkdir(SHOTS, { recursive: true });
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
});
after(async () => { await browser.close(); });

/** A page with the card, once it shows `ready` (its controls, unless a test expects otherwise). */
async function open(width: number, states: StateMap, ready = ".controls"): Promise<Page> {
  const page = await browser.newPage();
  await page.setViewport({ width: width + 32, height: 560 });
  await page.setContent(harness(width, bundle));
  await setStates(page, states);
  await page.waitForFunction((t, r) => document.querySelector(t)!.shadowRoot!.querySelector(r) !== null, {}, TAG, ready);
  return page;
}

async function setStates(page: Page, states: StateMap): Promise<void> {
  await page.evaluate((s) => { window.setStates(s); }, states);
}

/** Every region and tile says something (R5). */
async function emptyRegions(page: Page): Promise<string[]> {
  return page.evaluate((t) => {
    const root = document.querySelector(t)!.shadowRoot!;
    const empty: string[] = [];
    for (const s of [".phase", ".label", ".sub", ".stext"]) if (!root.querySelector(s)!.textContent.trim()) empty.push(s);
    if (!root.querySelector(".health")!.getAttribute("aria-label")) empty.push("header");
    for (const tile of root.querySelectorAll(".tile .how")) if (!tile.textContent.trim()) empty.push("tile");
    return empty;
  }, TAG);
}

const options = (page: Page) => page.evaluate((t) => [...document.querySelector(t)!.shadowRoot!.querySelectorAll<HTMLButtonElement>(".opt")]
  .map((b) => `${b.textContent.trim()}:${b.getAttribute("aria-checked") === "true" ? (b.classList.contains("settled") ? "filled" : "outlined") : "-"}${b.disabled ? ":disabled" : ""}`), TAG);

for (const width of [320, 600]) {
  describe(`theatre at ${width} px`, () => {
    it("keeps every region in the same place in every state, with no empty region or small target (R1, R2, R5)", async () => {
      const page = await open(width, SCENARIOS["ready"]!);
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      const baseline = await boxes(page);
      const card = baseline[".card"]!;
      const controls = baseline[".controls"]!;
      assert.ok(card.y + card.height - (controls.y + controls.height) <= 2, "slack space below the controls");
      const problems: string[] = [];
      for (const [name, states] of Object.entries(SCENARIOS)) {
        await setStates(page, states);
        assert.deepEqual(await boxes(page), baseline, `${name} moved a region`);
        const overflow = await page.evaluate((t) => { const s = document.querySelector(t)!.shadowRoot!.querySelector<HTMLElement>(".stage")!; return s.scrollHeight - s.clientHeight; }, TAG);
        if (overflow > 0) problems.push(`${name}: stage overflows by ${overflow} px`);
        problems.push(...(await emptyRegions(page)).map((r) => `${name}: empty ${r}`));
        problems.push(...(await smallTargets(page)).map((t) => `${name}: small ${t}`));
        await page.screenshot({ path: `${SHOTS}/theatre-${width}-${name}.png` });
      }
      await page.evaluate(() => { document.body.classList.add("dark"); });
      await setStates(page, SCENARIOS["switching"]!);
      await page.screenshot({ path: `${SHOTS}/theatre-${width}-switching-dark.png` });
      assert.deepEqual(problems, []);
      await page.close();
    });
  });
}

describe("theatre controls", () => {
  it("fills the activity the node reports ready, and outlines one it is still switching to (R6)", async () => {
    const page = await open(390, SCENARIOS["ready"]!);
    assert.deepEqual(await options(page), ["Off:-", "TV:filled", "Projector:-", "Shield:filled", "PS5:-"]);
    await setStates(page, SCENARIOS["switching"]!);
    assert.deepEqual(await options(page), ["Off:-", "TV:-", "Projector:outlined", "Shield:-", "PS5:outlined"]);
    assert.equal((await state(page, ".label")).text, "Projector · PS5");
    assert.equal((await state(page, ".stext")).text, "Switching · to Projector · PS5");
    await page.close();
  });

  it("asks the node's activity select for the screen with the chosen source, and waits for the node to take it", async () => {
    const page = await open(390, SCENARIOS["ready"]!);
    await click(page, ".opt[data-screen='2']");
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "select", service: "select_option", data: { entity_id: "x.lounge_theatre_activity", option: "projector_shield" } },
    ]);
    const pending = () => page.evaluate((t) => document.querySelector(t)!.shadowRoot!.querySelector(".opt[data-screen='2']")!.classList.contains("pending"), TAG);
    assert.equal(await pending(), true);
    await setStates(page, { ...SCENARIOS["ready"]!, activity: select("projector_shield"), phase: phase("transitioning", [], "2026-12-24T18:00:00Z", null) });
    assert.equal(await pending(), false, "the node has taken it once its desired activity changes");
    await page.close();
  });

  it("keeps Source in place but disabled while Off, and changes only the source otherwise", async () => {
    const page = await open(390, SCENARIOS["off"]!);
    assert.deepEqual(await options(page), ["Off:filled", "TV:-", "Projector:-", "Shield:-:disabled", "PS5:-:disabled"]);
    await setStates(page, SCENARIOS["ready"]!);
    await click(page, ".opt[data-source='playstation']");
    assert.deepEqual(await page.evaluate("window.calls"), [
      { domain: "select", service: "select_option", data: { entity_id: "x.lounge_theatre_activity", option: "tv_ps5" } },
    ]);
    await page.close();
  });

  it("disables every choice while the controller is unavailable, keeping the node's last screens, and moves within a row by arrow keys", async () => {
    const page = await open(390, SCENARIOS["ready"]!);
    await setStates(page, SCENARIOS["unavailable"]!);
    assert.deepEqual(await options(page), ["Off:-:disabled", "TV:-:disabled", "Projector:-:disabled", "Shield:-:disabled", "PS5:-:disabled"]);
    await setStates(page, SCENARIOS["ready"]!);
    await page.evaluate((t) => { document.querySelector(t)!.shadowRoot!.querySelector<HTMLElement>(".opt[data-screen='1']")!.focus(); }, TAG);
    await page.keyboard.press("ArrowRight");
    const focused = await page.evaluate((t) => document.querySelector(t)!.shadowRoot!.activeElement?.textContent.trim(), TAG);
    assert.equal(focused, "Projector");
    await page.close();
  });

  it("says what it can't show rather than guessing or sending a request the node refuses", async () => {
    const placeholder = async (states: StateMap): Promise<string> => {
      const page = await open(390, states, ".placeholder");
      await page.waitForFunction((t) => document.querySelector(t)!.shadowRoot!.querySelector(".placeholder")!.textContent !== "Loading…", {}, TAG);
      const text = (await state(page, ".placeholder")).text;
      await page.close();
      return text;
    };
    assert.match(await placeholder({ ...SCENARIOS["ready"]!, activity: ["tv_shield", { options: [...OPTIONS, "radio"], activities: ACTIVITIES }] }),
      /doesn't say which screen these activities use: radio/);
    assert.match(await placeholder({ ...SCENARIOS["ready"]!, activity: ["tv_shield", { options: OPTIONS }] }), /needs node 8\.3\.0 or later/);
    assert.match(await placeholder(SCENARIOS["unavailable"]!), /^Unavailable: the theatre controller isn't running$/, "loaded while the controller is offline");
  });

  it("refuses the old screens configuration, so a card can't silently drop it", async () => {
    const page = await open(390, SCENARIOS["ready"]!);
    const message = await page.evaluate((t) => {
      const card = document.createElement(t) as HTMLElement & { setConfig(config: object): void };
      try { card.setConfig({ type: `custom:${t}`, device_id: "dev", screens: [] }); return "accepted"; } catch (error) { return (error as Error).message; }
    }, TAG);
    assert.match(message, /screens is no longer used/);
    await page.close();
  });
});
