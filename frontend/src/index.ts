// Registers the card with the browser and with Home Assistant's card picker.

import { NrhaChannelCard } from "./card.ts";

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

if (!customElements.get("nrha-channel-card")) {
  customElements.define("nrha-channel-card", NrhaChannelCard);
  window.customCards ??= [];
  window.customCards.push({
    type: "nrha-channel-card",
    name: "Node-RED Home Automation channel",
    description: "Heating or hot water from the Node-RED Home Automation nodes",
  });
}
