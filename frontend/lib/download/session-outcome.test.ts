import { test } from "node:test";
import assert from "node:assert/strict";
import { bulkOutcome } from "./session-outcome.ts";

const base = { saved: 3, skipped: 0, failed: 0 };

test("every photo saved is a success", () => {
  assert.deepEqual(bulkOutcome(base, null), { status: "success" });
  assert.deepEqual(bulkOutcome({ ...base, handedOff: 3 }, null), { status: "success" });
});

test("failed photos carry the reasons and ids", () => {
  assert.deepEqual(bulkOutcome({ ...base, failed: 2, failureReasons: ["HTTP 404", "Timed out"], failedIds: ["a", "b"] }, null), {
    status: "failed",
    failureReason: "HTTP 404; Timed out",
    failedMediaIds: ["a", "b"],
  });
  assert.equal(bulkOutcome({ ...base, failed: 1 }, null).status, "failed");
});

test("cancelled, stopped, errored and missing results are failures", () => {
  assert.deepEqual(bulkOutcome({ ...base, saved: 0, cancelled: true }, null), { status: "failed", failureReason: "Cancelled before it started" });
  assert.deepEqual(bulkOutcome({ ...base, aborted: true }, null), { status: "failed", failureReason: "Stopped by the guest", failedMediaIds: undefined });
  assert.deepEqual(bulkOutcome(base, "Folder refused"), { status: "failed", failureReason: "Folder refused", failedMediaIds: undefined });
  assert.deepEqual(bulkOutcome(null, null), { status: "failed", failureReason: "The download did not finish" });
});
