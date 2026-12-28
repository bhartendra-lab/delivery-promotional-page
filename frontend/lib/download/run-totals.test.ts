import { test } from "node:test";
import assert from "node:assert/strict";
import { createRunTotals } from "./run-totals.ts";
import { bulkOutcome } from "./session-outcome.ts";

test("a split ZIP keeps the failed photos of every part, not just the last", () => {
  const totals = createRunTotals(["a", "b", "c", "d"]);
  totals.add(["a", "b"], { saved: 1, skipped: 0, failedIds: ["b"], failureReasons: ["HTTP 404"] });
  totals.add(["c", "d"], { saved: 2, skipped: 0, failedIds: [] });
  assert.deepEqual(bulkOutcome(totals.summary(), null), {
    status: "failed",
    failureReason: "HTTP 404",
    failedMediaIds: ["b"],
  });
});

test("a part that threw and then worked is not a failure", () => {
  const totals = createRunTotals(["a", "b"]);
  totals.add(["a", "b"], null);
  assert.deepEqual(totals.summary().failedIds, ["a", "b"]);
  totals.add(["a", "b"], { saved: 2, skipped: 0, failedIds: [] });
  assert.deepEqual(bulkOutcome(totals.summary(), null), { status: "success" });
});

test("a split ZIP stopped after part 1 lists the photos of the parts never started", () => {
  const totals = createRunTotals(["a", "b", "c"]);
  totals.add(["a"], { saved: 1, skipped: 0, failedIds: [] });
  const outcome = bulkOutcome({ ...totals.summary(), aborted: true }, null);
  assert.equal(outcome.status, "failed");
  assert.deepEqual(outcome.status === "failed" && outcome.failedMediaIds, ["b", "c"]);
});

test("a second method only counts the photos it was given", () => {
  const totals = createRunTotals(["a", "b", "c", "d"]);
  totals.add(["a", "b", "c", "d"], { saved: 1, skipped: 1, failedIds: ["c"], unsavedIds: ["c", "d"] });
  assert.equal(totals.summary().failed, 1);
  totals.add(["c", "d"], { saved: 2, skipped: 0, failedIds: [] });
  const { saved, skipped, failed, unsavedIds } = totals.summary();
  assert.deepEqual({ saved, skipped, failed, unsavedIds }, { saved: 3, skipped: 1, failed: 0, unsavedIds: [] });
});

test("a run cut off by the page closing still knows what had arrived", () => {
  const totals = createRunTotals(["a", "b", "c"]);
  totals.arrived("a");
  assert.deepEqual(totals.summary().unsavedIds, ["b", "c"]);
  // The run's own result, when it does come, is what counts.
  totals.add(["a", "b", "c"], { saved: 1, skipped: 0, unsavedIds: ["b", "c"] });
  assert.deepEqual([totals.summary().saved, totals.summary().unsavedIds], [1, ["b", "c"]]);
});

test("a folder is named only while every photo is in it", () => {
  const totals = createRunTotals(["a", "b"]);
  totals.add(["a", "b"], { saved: 1, skipped: 0, unsavedIds: ["b"], folderName: "Wedding" });
  assert.equal(totals.summary().folderName, "Wedding");
  totals.add(["b"], { saved: 1, skipped: 0 }); // the rest went into a ZIP
  assert.equal(totals.summary().folderName, undefined);
});
