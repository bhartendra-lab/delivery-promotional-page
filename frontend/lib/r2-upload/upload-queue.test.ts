import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_QUEUE,
  batchInputs,
  batchLabel,
  batchTierLabel,
  groupByFirstSubfolder,
  normalizeBatchPlan,
  queueReservation,
  summarizeBatch,
  type UploadBatchPlan,
  type UploadBatchSummary,
} from "./upload-queue.ts";

// Silence the engine-boundary filter's console.warn summaries in test output.
console.warn = () => {};

function file(name: string, type = "image/jpeg", webkitRelativePath = ""): File {
  return { name, type, size: 1000, lastModified: 1, webkitRelativePath } as unknown as File;
}

const base = { variant: "2560" as const, watermark: true, watermarkPresetId: null };

test("batchLabel names one folder, or the first plus how many more", () => {
  assert.equal(batchLabel([]), "Photos");
  assert.equal(batchLabel(["Camera A"]), "Camera A");
  assert.equal(batchLabel(["Camera A", "Camera B", "Drone"]), "Camera A + 2 more");
});

test("batchTierLabel is short enough for a phone row", () => {
  assert.equal(batchTierLabel("2560"), "HD");
  assert.equal(batchTierLabel("4096"), "4K");
  assert.equal(batchTierLabel("original"), "Original");
});

test("normalizeBatchPlan drops non-images and empty groups, and null when nothing is left", () => {
  const plan: UploadBatchPlan = {
    mode: "grouped",
    groups: [
      { name: "Camera A", files: [file("a.jpg"), file("a.CR2", "image/x-canon-cr2"), file("._a.jpg")] },
      { name: "Raw only", files: [file("b.NEF", "")] },
    ],
    ...base,
  };
  const out = normalizeBatchPlan(plan);
  assert.ok(out && out.mode === "grouped");
  assert.deepEqual(
    out.groups.map((g) => [g.name, g.files.map((f) => f.name)]),
    [["Camera A", ["a.jpg"]]],
  );
  assert.equal(normalizeBatchPlan({ mode: "single", files: [file("x.txt", "text/plain")], targetFolderId: "f1", targetFolderName: "A", ...base }), null);
});

test("summarizeBatch counts photos and carries the dialog's limit figures", () => {
  const plan: UploadBatchPlan = {
    mode: "grouped",
    groups: [
      { name: "Camera B", files: [file("1.jpg"), file("2.jpg")] },
      { name: "Camera B", files: [file("3.jpg")] },
      { name: "Drone", files: [file("4.jpg")] },
    ],
    ...base,
    variant: "4096",
    capUnits: 8,
    estimateGB: 0.4,
  };
  const s = summarizeBatch(plan, "id1", 42);
  assert.equal(s.label, "Camera B + 1 more");
  assert.deepEqual(s.folderNames, ["Camera B", "Drone"]);
  assert.equal(s.photoCount, 4);
  assert.equal(s.variant, "4096");
  assert.equal(s.capUnits, 8);
  assert.equal(s.estimateGB, 0.4);
  assert.equal(s.addedAt, 42);
});

test("batchInputs targets the resolved folder ids and skips an unresolved group", () => {
  const plan: UploadBatchPlan = {
    mode: "grouped",
    groups: [
      { name: "Camera A", files: [file("1.jpg")] },
      { name: "Lost", files: [file("2.jpg")] },
    ],
    ...base,
  };
  const inputs = batchInputs(plan, new Map([["Camera A", "fA"]]));
  assert.deepEqual(
    inputs.map((i) => [i.file.name, i.customFolderId, i.folderName]),
    [["1.jpg", "fA", "Camera A"]],
  );
  const single = batchInputs(
    { mode: "single", files: [file("9.jpg")], targetFolderId: "f9", targetFolderName: "Haldi", ...base },
    new Map(),
  );
  assert.deepEqual(single.map((i) => [i.customFolderId, i.folderName]), [["f9", "Haldi"]]);
});

test("groupByFirstSubfolder uses the subfolder, else the picked folder", () => {
  const groups = groupByFirstSubfolder([
    file("1.jpg", "image/jpeg", "Wedding/Camera A/1.jpg"),
    file("2.jpg", "image/jpeg", "Wedding/Camera B/2.jpg"),
    file("3.jpg", "image/jpeg", "Haldi/3.jpg"),
  ]);
  assert.deepEqual(groups.map((g) => [g.name, g.files.length]), [["Camera A", 1], ["Camera B", 1], ["Haldi", 1]]);
});

function summary(over: Partial<UploadBatchSummary>): UploadBatchSummary {
  return {
    id: "x",
    label: "X",
    folderNames: ["X"],
    photoCount: 100,
    variant: "2560",
    watermark: true,
    capUnits: null,
    estimateGB: null,
    addedAt: 0,
    ...over,
  };
}

test("queueReservation counts what the running batch still owes plus everything queued", () => {
  const units = (count: number, variant: string) => (variant === "4096" ? count * 2 : count);
  const r = queueReservation(
    {
      ...EMPTY_QUEUE,
      current: summary({ photoCount: 200, variant: "4096", estimateGB: 2 }),
      pending: [summary({ photoCount: 50, capUnits: 50, estimateGB: 0.5 }), summary({ photoCount: 30, variant: "4096" })],
    },
    100,
    units,
  );
  // Running: 100 of 200 left at 4K → 200 units, half of 2 GB. Queued: 50 priced
  // by the dialog, and 30 at 4K priced here (no dialog figure) → 60.
  assert.deepEqual(r, { photos: 180, units: 310, gb: 1.5 });
});

test("queueReservation is empty when nothing is running or queued", () => {
  assert.deepEqual(queueReservation(EMPTY_QUEUE, 0, (n) => n), { photos: 0, units: 0, gb: 0 });
});
