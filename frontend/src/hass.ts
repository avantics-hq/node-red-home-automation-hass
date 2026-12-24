// The parts of Home Assistant's frontend `hass` object the card uses. Home
// Assistant publishes no type package, so these mirror its documented shape.

export interface HassEntity {
  readonly entity_id: string;
  readonly state: string;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly last_changed: string;
  readonly last_updated: string;
}

export interface HomeAssistant {
  readonly states: Readonly<Record<string, HassEntity | undefined>>;
  readonly locale?: { readonly language: string };
  readonly language?: string;
  /** Home Assistant's own time zone: the receiver's schedule is kept in local time. */
  readonly config?: { readonly time_zone?: string };
  callWS<T>(message: { type: string } & Record<string, unknown>): Promise<T>;
  callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown>;
}

/** One configured channel, as the integration's websocket command returns it. */
export interface ChannelInfo {
  readonly entry_id: string;
  readonly title: string;
  readonly device_id: string;
  readonly channel: "heating" | "hot_water";
  readonly base_topic: string;
  readonly entities: Readonly<Partial<Record<Role, string>>>;
}

export interface ChannelsResult {
  readonly channels: readonly ChannelInfo[];
}

/** Roles the card reads; the integration maps them from the node's unique IDs. */
export type Role =
  | "mode_control"
  | "target"
  | "mode"
  | "boost"
  | "boost_minutes_left"
  | "end_boost"
  | "last_reported"
  | "reporting"
  | "next_schedule_change"
  | "room_temperature"
  | "calling"
  | "override"
  | "cylinder_temperature"
  | "ready"
  | "ready_at"
  | "last_request"
  | "schedule";

export const WS_CHANNELS = "node_red_home_automation/channels";
export const DOMAIN = "node_red_home_automation";
