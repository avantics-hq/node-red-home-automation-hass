// The cards' visual editor hooks, from the built bundle: Home Assistant's form
// editor reads getConfigForm, checks a config with its assertConfig, and starts a
// new card from getStubConfig.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { BUNDLE, CHROME } from "./support.ts";

let browser: Browser;
let page: Page;

before(async () => {
  const bundle = await readFile(BUNDLE, "utf8");
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
  page = await browser.newPage();
  await page.setContent(`<!doctype html><html><body><script type="module">${bundle}</script></body></html>`);
  await page.waitForFunction(() => ["nrha-channel-card", "nrha-theatre-card", "nrha-summary-card"].every((t) => customElements.get(t)));
});
after(async () => { await browser.close(); });

/** Field names of a schema, with an expandable section's fields inside it. */
const fields = (tag: string) => page.evaluate((t) => {
  const form = (customElements.get(t) as unknown as { getConfigForm(): { schema: { name: string; schema?: { name: string }[] }[] } }).getConfigForm();
  return form.schema.flatMap((s) => (s.schema ? s.schema.map((x) => x.name) : [s.name]));
}, tag);

/** What the form's assertConfig says about each config: "ok" or the card's own message. */
const assertions = (tag: string, configs: object[]) => page.evaluate((t, list) => {
  const form = (customElements.get(t) as unknown as { getConfigForm(): { assertConfig(c: object): void } }).getConfigForm();
  return list.map((c) => { try { form.assertConfig({ type: `custom:${t}`, ...c }); return "ok"; } catch (error) { return (error as Error).message; } });
}, tag, configs);

const DEVICES = {
  zigbee: { manufacturer: "Hive", model: "SLR2d" },
  water: { manufacturer: "Node-RED", model: "Hot water node" },
  heat: { manufacturer: "Node-RED", model: "Heating node" },
  theatre: { manufacturer: "Node-RED", model: "Deterministic theatre activity controller" },
};
const stub = (tag: string, devices: object = DEVICES) => page.evaluate((t, d) =>
  (customElements.get(t) as unknown as { getStubConfig(hass?: object): object }).getStubConfig({ devices: d }), tag, devices);

describe("visual editors", () => {
  it("offer every option each card takes, actions included for the summary", async () => {
    assert.deepEqual(await fields("nrha-channel-card"), ["device_id", "name", "show_name", "ready_temperature"]);
    assert.deepEqual(await fields("nrha-theatre-card"), ["device_id", "name", "show_name", "labels", "devices"]);
    assert.deepEqual(await fields("nrha-summary-card"), ["device_ids", "name", "show_name", "tap_action", "hold_action", "double_tap_action"]);
  });

  it("refuse what the card refuses, with the card's own words", async () => {
    const [ok, noDevice, badTemp] = await assertions("nrha-channel-card", [{ device_id: "d" }, { device_id: "" }, { device_id: "d", ready_temperature: -1 }]);
    assert.equal(ok, "ok");
    assert.match(noDevice!, /device_id is required/);
    assert.match(badTemp!, /ready_temperature/);
    const [theatreOk, oldScreens, badLabels] = await assertions("nrha-theatre-card", [{ device_id: "d", labels: { playstation: "PS5" } }, { device_id: "d", screens: [] }, { device_id: "d", labels: { playstation: "" } }]);
    assert.equal(theatreOk, "ok");
    assert.match(oldScreens!, /screens is no longer used/);
    assert.match(badLabels!, /^labels:/);
    const [summaryOk, threeDevices, badAction] = await assertions("nrha-summary-card", [{ tap_action: { action: "navigate", navigation_path: "/x" } }, { device_ids: ["a", "b", "c"] }, { hold_action: "more-info" }]);
    assert.equal(summaryOk, "ok");
    assert.match(threeDevices!, /device_ids/);
    assert.match(badAction!, /^hold_action:/);
  });

  it("start a new card on the first of the node's own devices, never another integration's", async () => {
    assert.deepEqual(await stub("nrha-channel-card"), { device_id: "heat" }, "heating before hot water");
    assert.deepEqual(await stub("nrha-theatre-card"), { device_id: "theatre" });
    assert.deepEqual(await stub("nrha-channel-card", { zigbee: DEVICES.zigbee }), { device_id: "" });
    assert.deepEqual(await stub("nrha-summary-card"), {}, "the summary picks its channels itself and has no action by default");
  });
});
