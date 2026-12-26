// The cards' visual editors: Home Assistant's own form editor (a card's static
// getConfigForm), so every option can be set in the dashboard's UI as well as in
// YAML. Device pickers list only the node package's own devices; the form checks a
// config with the card's own setConfig, so the editor and YAML refuse the same things.

import type { HomeAssistant } from "./hass.ts";

/** A device selector filter: the node package's devices, as MQTT discovery announces them. */
interface DeviceFilter {
  readonly integration: "mqtt";
  readonly manufacturer: "Node-RED";
  readonly model: string;
}

const node = (model: string): DeviceFilter => ({ integration: "mqtt", manufacturer: "Node-RED", model });
export const CHANNEL_DEVICES: readonly DeviceFilter[] = [node("Heating node"), node("Hot water node")];
export const THEATRE_DEVICES: readonly DeviceFilter[] = [node("Deterministic theatre activity controller")];

/** One ha-form schema entry; Home Assistant documents the selectors. */
type SchemaItem = Readonly<Record<string, unknown>>;

export interface ConfigForm {
  readonly schema: readonly SchemaItem[];
  computeLabel(item: { name: string }): string | undefined;
  computeHelper(item: { name: string }): string | undefined;
  assertConfig(config: Record<string, unknown>): void;
}

/** The first of the node package's devices that matches, for a new card's starting config; "" when there's none. */
export function firstDevice(hass: HomeAssistant | undefined, filters: readonly DeviceFilter[]): string {
  const devices = Object.entries(hass?.devices ?? {});
  for (const filter of filters) {
    const found = devices.find(([, d]) => d.manufacturer === filter.manufacturer && d.model === filter.model);
    if (found) return found[0];
  }
  return "";
}

/** A form for card `tag`, whose own setConfig decides what is valid. */
function form(tag: string, schema: readonly SchemaItem[], labels: Readonly<Record<string, string>>, helpers: Readonly<Record<string, string>>): ConfigForm {
  return {
    schema,
    computeLabel: (item) => labels[item.name],
    computeHelper: (item) => helpers[item.name],
    assertConfig: (config) => {
      const card = document.createElement(tag) as HTMLElement & { setConfig(config: Record<string, unknown>): void };
      card.setConfig(config);
    },
  };
}

const NAME: readonly SchemaItem[] = [
  { name: "name", selector: { text: {} } },
  { name: "show_name", default: true, selector: { boolean: {} } },
];
const NAME_LABELS = { name: "Name", show_name: "Show the name" };

export const CHANNEL_FORM = form("nrha-channel-card", [
  { name: "device_id", required: true, selector: { device: { filter: CHANNEL_DEVICES } } },
  ...NAME,
  { name: "ready_temperature", selector: { number: { min: 30, max: 80, step: 1, mode: "box", unit_of_measurement: "°C" } } },
], { device_id: "Heating or hot water node", ...NAME_LABELS, ready_temperature: "Ready temperature" }, {
  name: "Leave empty for the node's name",
  ready_temperature: "Hot water only: where the gauge marks the water ready. The node doesn't publish it yet.",
});

export const THEATRE_FORM = form("nrha-theatre-card", [
  { name: "device_id", required: true, selector: { device: { filter: THEATRE_DEVICES } } },
  ...NAME,
  { name: "labels", selector: { object: {} } },
  { name: "devices", default: "tiles", selector: { select: { mode: "dropdown", options: [
    { value: "tiles", label: "Tiles on the card (8 rows)" },
    { value: "details", label: "Behind a Devices button (compact, 5 rows)" },
  ] } } },
], { device_id: "Theatre controller", ...NAME_LABELS, labels: "Labels", devices: "Devices" }, {
  name: "Leave empty for the node's name",
  devices: "Where the five device tiles go. Either way the header dot shows when a device isn't ready.",
  labels: "Names for the theatre's screen and source ids, for example playstation: PS5. The theatre publishes ids, not names.",
});

export const SUMMARY_FORM = form("nrha-summary-card", [
  { name: "device_ids", selector: { device: { multiple: true, filter: CHANNEL_DEVICES } } },
  ...NAME,
  {
    name: "interactions",
    type: "expandable",
    flatten: true,
    title: "Interactions",
    icon: "mdi:gesture-tap",
    schema: [
      { name: "tap_action", selector: { ui_action: {} } },
      { name: "hold_action", selector: { ui_action: {} } },
      { name: "double_tap_action", selector: { ui_action: {} } },
    ],
  },
], { device_ids: "Heating and hot water nodes", ...NAME_LABELS, tap_action: "Tap action", hold_action: "Hold action", double_tap_action: "Double tap action" }, {
  device_ids: "Up to two. Leave empty for the first heating and the first hot water node.",
  name: "Leave empty for \"Heating & hot water\"",
  tap_action: "Nothing by default: choose where a tap goes, for example navigate to the full heating view",
});
