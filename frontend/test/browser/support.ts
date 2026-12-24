// What the cards' browser checks share: the built bundle, Chromium, and reading
// a card's shadow DOM. Set CHROME_PATH to a Chromium binary; screenshots go to
// $NRHA_SHOTS (default /tmp/nrha-card-shots).

import type { Page } from "puppeteer-core";

export const BUNDLE = new URL("../../../custom_components/node_red_home_automation/frontend/nrha-channel-card.js", import.meta.url);
export const SHOTS = process.env["NRHA_SHOTS"] ?? "/tmp/nrha-card-shots";
export const CHROME = process.env["CHROME_PATH"] ?? "/usr/sbin/chromium";
/** The five regions every card has (UX guide: card anatomy). */
export const REGIONS = [".card", ".header", ".stage", ".status", ".controls"] as const;

export interface Box { x: number; y: number; width: number; height: number }

/** Helpers bound to one card element, found by its tag. */
export function helpers(tag: string) {
  return {
    boxes: async (page: Page): Promise<Record<string, Box>> =>
      page.evaluate((t, selectors) => {
        const root = document.querySelector(t)!.shadowRoot!;
        return Object.fromEntries(selectors.map((s) => {
          const r = root.querySelector(s)!.getBoundingClientRect();
          return [s, { x: r.x, y: r.y, width: r.width, height: r.height }];
        }));
      }, tag, [...REGIONS]),

    /** Visible controls smaller than 40 px; a control may extend its hit area with ::after. */
    smallTargets: async (page: Page): Promise<string[]> =>
      page.evaluate((t) => {
        const root = document.querySelector(t)!.shadowRoot!;
        return [...root.querySelectorAll<HTMLElement>("button, [role=slider]")].flatMap((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || getComputedStyle(el).visibility === "hidden") return [];
          const after = getComputedStyle(el, "::after");
          const extra = after.content !== "none" ? -2 * parseFloat(after.top) : 0;
          const size = el.getAttribute("role") === "slider" ? 44 : Math.min(r.width, r.height + extra);
          return size >= 40 ? [] : [`${el.className || el.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`];
        });
      }, tag),

    click: async (page: Page, selector: string): Promise<void> => {
      await page.evaluate((t, s) => { document.querySelector(t)!.shadowRoot!.querySelector<HTMLElement>(s)!.click(); }, tag, selector);
    },

    state: async (page: Page, selector: string): Promise<{ disabled: boolean; text: string; hidden: boolean }> =>
      page.evaluate((t, s) => {
        const el = document.querySelector(t)!.shadowRoot!.querySelector<HTMLButtonElement>(s)!;
        return { disabled: el.disabled, text: el.textContent.trim(), hidden: el.hidden === true };
      }, tag, selector),
  };
}
