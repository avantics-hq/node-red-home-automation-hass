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
  /** The device registry, as the frontend holds it; a new card's starting config picks one of the node's devices. */
  readonly devices?: Readonly<Record<string, { readonly manufacturer?: string | null; readonly model?: string | null }>>;
  callWS<T>(message: { type: string } & Record<string, unknown>): Promise<T>;
  callService(domain: string, service: string, data?: Record<string, unknown>): Promise<unknown>;
}

/** One configured channel, as the integration's websocket command returns it. */
export interface ChannelInfo {
  readonly entry_id: string;
  readonly title: string;
  readonly device_id: string;
  readonly channel: "heating" | "hot_water" | "theatre";
  /** None for a theatre, whose requests go through its activity select. */
  readonly base_topic: string | null;
  readonly entities: Readonly<Partial<Record<Role | TheatreRole, string>>>;
}

/** A theatre state contract's roles: its entities' unique_id after "<area>_theatre_". */
export type TheatreRole =
  | "activity"
  | "current"
  | "phase"
  /** The theatre's readiness; the entity keeps its pre-4.0 name. */
  | "availability"
  | "failure"
  | "display_health"
  | "avr_health"
  | "source_health"
  | "lighting_health"
  | "backlighting_health";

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
