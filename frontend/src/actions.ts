// Home Assistant's card actions (UX guide R14): where a click goes is the
// dashboard's choice. A card takes tap_action, hold_action and double_tap_action
// from its configuration and hands the one the user made to Home Assistant with
// the hass-action event; it never navigates or picks a destination itself.

export type ActionName = "tap" | "hold" | "double_tap";

/** One of Home Assistant's action configs: {action: "navigate", navigation_path: "/…"}, {action: "more-info"}, … */
export type ActionConfig = Readonly<{ action: string } & Record<string, unknown>>;

export interface ActionsConfig {
  readonly tap_action?: ActionConfig;
  readonly hold_action?: ActionConfig;
  readonly double_tap_action?: ActionConfig;
}

const KEYS = { tap: "tap_action", hold: "hold_action", double_tap: "double_tap_action" } as const satisfies Record<ActionName, keyof ActionsConfig>;

/** Home Assistant's timings for its own cards' action handler. */
const HOLD_MS = 500;
const DOUBLE_TAP_MS = 250;

/** Checks the three action options' shape; Home Assistant itself checks what each action needs. Throws with what is wrong. */
export function checkActions(config: Readonly<Record<string, unknown>>): void {
  for (const key of Object.values(KEYS)) {
    const value = config[key];
    if (value === undefined) continue;
    if (typeof value !== "object" || value === null || Array.isArray(value) || typeof (value as { action?: unknown }).action !== "string") {
      throw new Error(`${key}: one of Home Assistant's actions, for example {action: navigate, navigation_path: /dashboard/view}`);
    }
  }
}

/** Whether the card does anything for this gesture; the default for every gesture is none. */
export function configured(config: ActionsConfig, name: ActionName): boolean {
  const action = config[KEYS[name]];
  return action !== undefined && action.action !== "none";
}

export function anyConfigured(config: ActionsConfig): boolean {
  return (Object.keys(KEYS) as ActionName[]).some((name) => configured(config, name));
}

/**
 * Turns presses on `target` into tap, hold and double tap, as Home Assistant's own
 * cards do, and fires hass-action from `host` for each configured one. Enter and
 * Space tap. Gestures that aren't configured do nothing: Home Assistant would
 * otherwise default a hold or tap to more-info.
 */
export function bindActions(host: HTMLElement, target: HTMLElement, config: () => ActionsConfig | null): void {
  let holdTimer: number | undefined;
  let held = false;
  let tapTimer: number | undefined;
  const fire = (name: ActionName): void => {
    const actions = config();
    if (!actions || !configured(actions, name)) return;
    const { tap_action, hold_action, double_tap_action } = actions;
    host.dispatchEvent(new CustomEvent("hass-action", {
      bubbles: true,
      composed: true,
      detail: { config: { tap_action, hold_action, double_tap_action }, action: name },
    }));
  };
  const cancelHold = (): void => { window.clearTimeout(holdTimer); holdTimer = undefined; };
  target.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    held = false;
    cancelHold();
    holdTimer = window.setTimeout(() => { held = true; holdTimer = undefined; fire("hold"); }, HOLD_MS);
  });
  target.addEventListener("pointerup", (event) => {
    if (event.button !== 0) return;
    cancelHold();
    if (held) return;
    const actions = config();
    if (actions && configured(actions, "double_tap")) {
      if (tapTimer !== undefined) {
        window.clearTimeout(tapTimer);
        tapTimer = undefined;
        fire("double_tap");
      } else {
        tapTimer = window.setTimeout(() => { tapTimer = undefined; fire("tap"); }, DOUBLE_TAP_MS);
      }
      return;
    }
    fire("tap");
  });
  target.addEventListener("pointercancel", cancelHold);
  target.addEventListener("pointerleave", cancelHold);
  target.addEventListener("contextmenu", (event) => {
    const actions = config();
    if (actions && configured(actions, "hold")) event.preventDefault();
  });
  target.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    fire("tap");
  });
}
