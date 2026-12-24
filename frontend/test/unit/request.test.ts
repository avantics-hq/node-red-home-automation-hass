import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RequestWatch, newRequestId, type LastRequest, type Outcome } from "../../src/request.ts";

const last = (requestId: string | null, outcome: Outcome, reason: string | null = null): LastRequest => ({ requestId, outcome, reason });

describe("RequestWatch", () => {
  it("waits through the node's progress and settles only on its own request's answer", () => {
    const watch = new RequestWatch("nrha-a");
    // The previous request is still on Last request until the node takes this one.
    assert.equal(watch.answer(last("nrha-old", "confirmed")), null);
    assert.equal(watch.answer(last(null, "confirmed")), null);
    assert.equal(watch.answer(last("nrha-a", "requested")), null);
    assert.equal(watch.answer(last("nrha-a", "sending")), null);
    assert.equal(watch.answer(last("nrha-a", "retry")), null);
    assert.deepEqual(watch.answer(last("nrha-a", "confirmed")), { failure: null });
  });

  it("says why a request failed or was refused, in words for the node's known reasons", () => {
    assert.deepEqual(new RequestWatch("a").answer(last("a", "failed", "setpoint-not-kept")),
      { failure: { lead: "Failed", detail: "the receiver didn't keep the temperature" } });
    assert.deepEqual(new RequestWatch("a").answer(last("a", "refused", "ask for a mode first")),
      { failure: { lead: "Refused", detail: "ask for a mode first" } });
    assert.deepEqual(new RequestWatch("a").answer(last("a", "failed")),
      { failure: { lead: "Failed", detail: "the receiver didn't carry it out" } });
  });

  it("reports a request replaced by a newer one, whether the node says so or publishes the newer one", () => {
    const superseded = new RequestWatch("a").answer(last("a", "superseded"));
    assert.equal(superseded?.failure?.lead, "Replaced");
    const watch = new RequestWatch("a");
    assert.equal(watch.answer(last("a", "sending")), null);
    assert.equal(watch.answer(last("frost-1", "requested"))?.failure?.lead, "Replaced");
  });
});

describe("newRequestId", () => {
  it("makes distinct ids within the node's 64-character limit", () => {
    const ids = new Set(Array.from({ length: 50 }, newRequestId));
    assert.equal(ids.size, 50);
    for (const id of ids) assert.ok(id.length >= 1 && id.length <= 64, id);
  });
});
