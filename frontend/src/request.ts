// Waiting for the node's answer to one request. The node publishes its
// channel's Last request with the caller's requestId; a request is settled by
// that answer, never by the card's reading of other state (UX guide R6).

const OUTCOMES = {
  requested: true,
  sending: true,
  retry: true,
  confirmed: true,
  failed: true,
  refused: true,
  superseded: true,
} as const satisfies Record<string, true>;

export type Outcome = keyof typeof OUTCOMES;

export const isOutcome = (value: unknown): value is Outcome => typeof value === "string" && Object.hasOwn(OUTCOMES, value);

/** The node's Last request, as far as the card needs it. */
export interface LastRequest {
  readonly requestId: string | null;
  readonly outcome: Outcome | null;
  readonly reason: string | null;
}

/** Why a request didn't take effect, as the status line says it. */
export interface Failure {
  readonly lead: string;
  readonly detail: string;
}

/** A settled request: confirmed (failure null) or not. */
export interface Answer {
  readonly failure: Failure | null;
}

/** The node's failure reasons, in words; any other reason is shown as the node gave it. */
const REASONS: Readonly<Record<string, string>> = {
  "setpoint-not-kept": "the receiver didn't keep the temperature",
  ended: "the boost ended before the receiver confirmed it",
  "older-generation": "a newer request was already in hand",
  "generation-conflict": "another request arrived at the same moment",
};

const reasonText = (reason: string | null, otherwise: string): string =>
  reason === null ? otherwise : (REASONS[reason] ?? reason);

const REPLACED: Answer = { failure: { lead: "Replaced", detail: "a newer request replaced it before it was confirmed" } };

/** Follows one request through the node's Last request. */
export class RequestWatch {
  /** True once the node has published this request, so a different one after it has replaced it. */
  #seen = false;
  readonly requestId: string;

  constructor(requestId: string) {
    this.requestId = requestId;
  }

  /** The request's answer, or null while the node is still working on it. */
  answer(last: LastRequest | null): Answer | null {
    if (last === null) return null;
    if (last.requestId !== this.requestId) return this.#seen ? REPLACED : null;
    this.#seen = true;
    switch (last.outcome) {
      case "confirmed":
        return { failure: null };
      case "failed":
        return { failure: { lead: "Failed", detail: reasonText(last.reason, "the receiver didn't carry it out") } };
      case "refused":
        return { failure: { lead: "Refused", detail: reasonText(last.reason, "the node refused it") } };
      case "superseded":
        return REPLACED;
      case "requested":
      case "sending":
      case "retry":
      case null:
        return null;
    }
  }
}

/**
 * A fresh id for one request: 1 to 64 characters, as the node accepts.
 * getRandomValues, not randomUUID: Home Assistant is often served over plain
 * HTTP, where randomUUID doesn't exist.
 */
export function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `nrha-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
