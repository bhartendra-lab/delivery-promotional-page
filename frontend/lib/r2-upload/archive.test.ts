import { test } from "node:test";
import assert from "node:assert/strict";
import { planArchivePartQueue, archiveMetadataFor, shouldDeferEmbedding, uploadEtaReport } from "./archive.ts";

// Only the pure planners are unit tested here — same convention as the backend
// (planDeletions, planMarkMigrated) and as dedup.test.ts. The surrounding
// upload machinery does real fetch/IndexedDB/canvas work and is exercised
// against a dev environment instead.

const MIB = 1024 * 1024;

/* ── planArchivePartQueue — resume mid-file ────────────────────────────── */

test("planArchivePartQueue: a fresh file has every part pending", () => {
  const { partCount, pending } = planArchivePartQueue({
    fileSize: 56 * MIB,
    partSize: 8 * MIB,
    completedParts: [],
  });
  assert.equal(partCount, 7);
  assert.deepEqual(pending, [1, 2, 3, 4, 5, 6, 7]);
});

test("planArchivePartQueue: three of seven parts stored resumes at part four", () => {
  const { partCount, pending } = planArchivePartQueue({
    fileSize: 56 * MIB,
    partSize: 8 * MIB,
    completedParts: [1, 2, 3],
  });
  assert.equal(partCount, 7);
  assert.equal(pending[0], 4, "must resume at the next missing part, not restart the file");
  assert.deepEqual(pending, [4, 5, 6, 7]);
});

test("planArchivePartQueue: parts land out of order, so gaps are filled by NUMBER not position", () => {
  // Several parts are in flight at once, so a stored list of [1, 4, 5] is
  // entirely normal. Resuming at 6 here would silently lose parts 2 and 3 and
  // the completion would fail (or worse, assemble short).
  const { pending } = planArchivePartQueue({
    fileSize: 56 * MIB,
    partSize: 8 * MIB,
    completedParts: [1, 4, 5],
  });
  assert.deepEqual(pending, [2, 3, 6, 7]);
});

test("planArchivePartQueue: a fully uploaded file has nothing pending", () => {
  const { pending } = planArchivePartQueue({
    fileSize: 56 * MIB,
    partSize: 8 * MIB,
    completedParts: [1, 2, 3, 4, 5, 6, 7],
  });
  assert.deepEqual(pending, []);
});

test("planArchivePartQueue: a trailing partial part still counts as a part", () => {
  const { partCount, pending } = planArchivePartQueue({
    fileSize: 25 * MIB, // 8 + 8 + 8 + 1
    partSize: 8 * MIB,
    completedParts: [],
  });
  assert.equal(partCount, 4);
  assert.deepEqual(pending, [1, 2, 3, 4]);
});

test("planArchivePartQueue: a file smaller than one part is a single part", () => {
  assert.deepEqual(
    planArchivePartQueue({ fileSize: 100, partSize: 8 * MIB, completedParts: [] }),
    { partCount: 1, pending: [1] },
  );
});

test("planArchivePartQueue: stored part numbers beyond the file are ignored, not trusted", () => {
  // A stale record from a run whose part size differed must not shrink the
  // queue for the current geometry.
  const { partCount, pending } = planArchivePartQueue({
    fileSize: 16 * MIB,
    partSize: 8 * MIB,
    completedParts: [1, 9, 99],
  });
  assert.equal(partCount, 2);
  assert.deepEqual(pending, [2]);
});

/* ── archiveMetadataFor — what create-media carries ────────────────────── */

test("archiveMetadataFor: a 2560 run carries no archive fields at all", () => {
  assert.deepEqual(
    archiveMetadataFor({ variant: "2560", archiveUrl: undefined, archiveSize: undefined }),
    {},
  );
  // Even if an archive URL somehow survived a tier change, "2560" wins.
  assert.deepEqual(
    archiveMetadataFor({ variant: "2560", archiveUrl: "https://cold/x", archiveSize: 10 }),
    {},
  );
});

test("archiveMetadataFor: a failed archive upload omits the fields WHOLESALE, so the row is written exactly as a 2560 row", () => {
  // This is the contract the whole archive failure path depends on: uploadOne
  // clears archiveUrl, and the photo is still delivered.
  assert.deepEqual(
    archiveMetadataFor({ variant: "original", archiveUrl: undefined, archiveSize: 78_643_200 }),
    {},
    "a size without a URL must never be recorded — it would meter bytes for an object that isn't there",
  );
  assert.deepEqual(archiveMetadataFor({ variant: "4096", archiveUrl: "" }), {});
});

test("archiveMetadataFor: a successful 4096 archive carries url, variant, size and checksum", () => {
  assert.deepEqual(
    archiveMetadataFor({
      variant: "4096",
      archiveUrl: "https://cold-media.vyavasth.in/companies/c1/event-media-archive/b1/n-a.jpg",
      archiveSize: 7_340_032,
      archiveChecksum: "sha256-tree-8MiB-v1:abc",
    }),
    {
      archive_url: "https://cold-media.vyavasth.in/companies/c1/event-media-archive/b1/n-a.jpg",
      archive_variant: "4096",
      archive_size: 7_340_032,
      archive_checksum: "sha256-tree-8MiB-v1:abc",
    },
  );
});

test("archiveMetadataFor: a missing checksum or size drops just that field, not the archive", () => {
  assert.deepEqual(
    archiveMetadataFor({ variant: "original", archiveUrl: "https://cold/x", archiveSize: 12 }),
    { archive_url: "https://cold/x", archive_variant: "original", archive_size: 12 },
  );
  assert.deepEqual(
    archiveMetadataFor({ variant: "original", archiveUrl: "https://cold/x" }),
    { archive_url: "https://cold/x", archive_variant: "original" },
  );
});

test("archiveMetadataFor: archive bytes are never folded into `size` — they are their own field", () => {
  const out = archiveMetadataFor({
    variant: "original",
    archiveUrl: "https://cold/x",
    archiveSize: 78_643_200,
  });
  assert.ok(!("size" in out), "archive_size must never leak into the delivery copy's `size`");
});

// ---- Regression: the archive fact must travel on the RECORD, not on the
// engine's live run state.
//
// What broke in production: `create-media` can be flushed on a LATER MOUNT
// (useUploadEngine calls resumePendingMetadata for uploaded-but-unsaved rows).
// At that point the engine has no active run — `variant` has reset to its
// "2560" default and the in-memory size/checksum maps are empty — so every
// archive that had already landed on B2 was silently omitted from the payload.
// 67 objects, 1.04 GB, were paid for with no Media document pointing at them.
// These cases pin the contract that fixed it. ----

test("archiveMetadataFor: a persisted record yields full metadata with nothing else in memory", () => {
  // Exactly the shape flushOneMetadataChunk now passes: all four off the record.
  const record = {
    archiveVariant: "original" as const,
    archiveUrl: "https://cold-media.vyavasth.in/companies/c1/event-media-archive/b1/ab12-SHU00042.JPG",
    archiveSize: 18_874_368,
    archiveChecksum: "sha256-abc",
  };
  assert.deepEqual(
    archiveMetadataFor({
      variant: record.archiveVariant,
      archiveUrl: record.archiveUrl,
      archiveSize: record.archiveSize,
      archiveChecksum: record.archiveChecksum,
    }),
    {
      archive_url: record.archiveUrl,
      archive_variant: "original",
      archive_size: 18_874_368,
      archive_checksum: "sha256-abc",
    },
  );
});

test("archiveMetadataFor: an absent variant omits the archive rather than half-recording it", () => {
  // A URL with no variant is the exact state the bug produced. Recording a
  // URL without its variant would be worse than omitting both.
  assert.deepEqual(
    archiveMetadataFor({ variant: undefined, archiveUrl: "https://cold/x.JPG", archiveSize: 12 }),
    {},
  );
});

test("archiveMetadataFor: size and checksum are optional — a record missing them still records the URL", () => {
  assert.deepEqual(
    archiveMetadataFor({ variant: "4096", archiveUrl: "https://cold/x.jpg" }),
    { archive_url: "https://cold/x.jpg", archive_variant: "4096" },
  );
});

/* ── shouldDeferEmbedding — holding the GPU pump back ──────────────────── */
// On an archive-tier run create-media chunks arrive minutes apart, further
// apart than the pump's idle-exit, so an un-deferred pump boots (~4 min) to do
// ~9 s of work and then dies — repeatedly. These pin when we hold it back.

const ORIGINAL = 0.95;
const HIGH_RES = 0.8;

test("shouldDeferEmbedding: a 2560 run never defers — its chunks keep the pump warm", () => {
  assert.equal(shouldDeferEmbedding({ threshold: 0, resolved: 0, total: 100 }), false);
  assert.equal(shouldDeferEmbedding({ threshold: 0, resolved: 50, total: 100 }), false);
});

test("shouldDeferEmbedding: an original run defers below 95% and releases at it", () => {
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 94, total: 100 }), true);
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 95, total: 100 }), false);
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 100, total: 100 }), false);
});

test("shouldDeferEmbedding: a 4096 run releases earlier, at 80%", () => {
  assert.equal(shouldDeferEmbedding({ threshold: HIGH_RES, resolved: 79, total: 100 }), true);
  assert.equal(shouldDeferEmbedding({ threshold: HIGH_RES, resolved: 80, total: 100 }), false);
  // The same progress that releases a 4096 run still defers an original one.
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 80, total: 100 }), true);
});

test("shouldDeferEmbedding: a run with nothing registered yet defers", () => {
  // The safe direction — the backend's deadline is what releases it.
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 0, total: 0 }), true);
});

test("shouldDeferEmbedding: the terminal drain always releases", () => {
  // No later chunk can cross the threshold, so waiting out the backend's
  // deadline would be pure delay. True even for a run cancelled at 10%.
  assert.equal(
    shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 10, total: 100, final: true }),
    false,
  );
  assert.equal(
    shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 0, total: 0, final: true }),
    false,
  );
});

test("shouldDeferEmbedding: a tiny run still crosses its threshold", () => {
  // 1 of 1 is 100%, so a single-photo run is never left waiting on a deadline.
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 1, total: 1 }), false);
  assert.equal(shouldDeferEmbedding({ threshold: ORIGINAL, resolved: 0, total: 1 }), true);
});

test("shouldDeferEmbedding: a threshold of 1 releases only when everything is resolved", () => {
  assert.equal(shouldDeferEmbedding({ threshold: 1, resolved: 99, total: 100 }), true);
  assert.equal(shouldDeferEmbedding({ threshold: 1, resolved: 100, total: 100 }), false);
});

/* ── uploadEtaReport — when this run expects to finish ──────────────────── */

test("uploadEtaReport: remaining photos at this run's own pace, rounded up to a second", () => {
  // 100 of 1,000 done in 50 s: 900 more at 0.5 s each.
  assert.deepEqual(uploadEtaReport({ total: 1000, resolved: 100, resolvedAtRunStart: 0, elapsedMs: 50_000 }), {
    etaSeconds: 450,
    remainingPhotos: 900,
  });
  // 7 to go at 31 s per 10 photos = 21.7 s -> 22.
  assert.deepEqual(uploadEtaReport({ total: 17, resolved: 10, resolvedAtRunStart: 0, elapsedMs: 31_000 }), {
    etaSeconds: 22,
    remainingPhotos: 7,
  });
});

test("uploadEtaReport: photos done before a resume don't make the run look fast", () => {
  // 600 were already done; this run did 20 in 60 s (3 s each) and has 380 to go.
  const r = uploadEtaReport({ total: 1000, resolved: 620, resolvedAtRunStart: 600, elapsedMs: 60_000 });
  assert.deepEqual(r, { etaSeconds: 1140, remainingPhotos: 380 });
});

test("uploadEtaReport: nothing until the pace means something", () => {
  assert.equal(uploadEtaReport({ total: 500, resolved: 9, resolvedAtRunStart: 0, elapsedMs: 120_000 }), null);
  assert.equal(uploadEtaReport({ total: 500, resolved: 50, resolvedAtRunStart: 0, elapsedMs: 29_999 }), null);
  // A resume that sent leftovers back to pending can sit below its start.
  assert.equal(uploadEtaReport({ total: 500, resolved: 40, resolvedAtRunStart: 45, elapsedMs: 60_000 }), null);
});

test("uploadEtaReport: nothing left to go is 0, even before the pace is known", () => {
  assert.deepEqual(uploadEtaReport({ total: 30, resolved: 30, resolvedAtRunStart: 28, elapsedMs: 1_000 }), {
    etaSeconds: 0,
    remainingPhotos: 0,
  });
});

test("uploadEtaReport: an open-ended source (a camera connection) never estimates", () => {
  assert.equal(
    uploadEtaReport({ total: 1000, resolved: 100, resolvedAtRunStart: 0, elapsedMs: 50_000, openEnded: true }),
    null,
  );
});

test("uploadEtaReport: a very slow run sends the backend's cap, 7 days", () => {
  const r = uploadEtaReport({ total: 100_000, resolved: 10, resolvedAtRunStart: 0, elapsedMs: 3_600_000 });
  assert.equal(r?.etaSeconds, 604800);
});
