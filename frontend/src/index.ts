// Registers the cards with the browser and with Home Assistant's card picker.

import { NrhaChannelCard } from "./card.ts";
import { NrhaSummaryCard } from "./summary.ts";
import { NrhaTheatreCard } from "./theatre/card.ts";

interface CustomCardEntry {
  readonly type: string;
  readonly name: string;
  readonly description: string;
}

declare global {
  interface Window {
    customCards?: CustomCardEntry[];
  }
}

const CARDS: readonly (CustomCardEntry & { readonly element: CustomElementConstructor })[] = [
  { type: "nrha-channel-card", name: "Node-RED Home Automation channel", description: "Heating or hot water from the Node-RED Home Automation nodes", element: NrhaChannelCard },
  { type: "nrha-theatre-card", name: "Node-RED Home Automation theatre", description: "A theatre's activity and devices from the Node-RED Home Automation nodes", element: NrhaTheatreCard },
  { type: "nrha-summary-card", name: "Node-RED Home Automation summary", description: "Heating and hot water at a glance, opening the full controls", element: NrhaSummaryCard },
];

for (const { element, ...entry } of CARDS) {
  if (customElements.get(entry.type)) continue;
  customElements.define(entry.type, element);
  window.customCards ??= [];
  window.customCards.push(entry);
}
