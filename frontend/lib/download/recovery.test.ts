import { test } from "node:test";
import assert from "node:assert/strict";
import { MEMORY_ZIP_CAP_DESKTOP, MEMORY_ZIP_CAP_MOBILE } from "./capability.ts";
import { MAX_BATCHES, planDownload, type PlanSource } from "./plan.ts";
import { offerRecovery, planZipFallback, recoveryCopy, recoveryKind, type RecoveryKind } from "./recovery.ts";

const MB = 1024 * 1024;
const gallery = (n: number, bytes = 1 * MB): PlanSource[] =>
  Array.from({ length: n }, (_, i) => ({ mediaId: `m${i}`, url: `https://media.example/m${i}.jpg`, name: `P${i}.jpg`, bytes }));
const idsOf = (sources: PlanSource[]) => new Set(sources.map((s) => s.mediaId));

const base = (sources: PlanSource[], memoryCap = MEMORY_ZIP_CAP_MOBILE) => ({
  sources,
  only: idsOf(sources),
  tier: "2560" as const,
  memoryCap,
  savePicker: true,
  permissionRefused: false,
  diskZipFailed: false,
});

test("one in-memory ZIP is used whenever the unsaved photos fit, save picker or not", () => {
  const all = gallery(1000);
  const only = new Set(all.slice(900).map((s) => s.mediaId)); // 100 MB left of 1,000 MB
  const plan = planZipFallback({ ...base(all), only });
  assert.equal(plan.method, "memoryZip");
  assert.equal(plan.items.length, 100);
});

test("the disk picker is only for sets one ZIP in memory cannot hold", () => {
  const big = gallery(1000);
  assert.equal(planZipFallback(base(big)).method, "streamZip");
  for (const no of [{ savePicker: false }, { permissionRefused: true }, { diskZipFailed: true }]) {
    assert.equal(planZipFallback({ ...base(big), ...no }).method, "batchedZip", JSON.stringify(no));
  }
});

test("with the disk picker ruled out, no ZIP ever exceeds the memory cap", () => {
  for (const cap of [MEMORY_ZIP_CAP_MOBILE, MEMORY_ZIP_CAP_DESKTOP]) {
    for (const n of [1, 299, 301, 1500, 5000, 20000]) {
      const plan = planZipFallback({ ...base(gallery(n), cap), diskZipFailed: true });
      if (plan.method === "blocked") continue;
      assert.ok(plan.batches.length <= MAX_BATCHES);
      for (const part of plan.batches) assert.ok(part.reduce((sum, i) => sum + i.bytes, 0) <= cap);
    }
  }
});

test("a smaller plan keeps the names of the full one", () => {
  const same = gallery(3).map((s) => ({ ...s, name: "DSC_1.jpg" }));
  const full = planDownload({ items: same, tier: "2560", capability: "directory", memoryCap: 1 });
  const rest = planDownload({ items: same, tier: "2560", capability: "directory", memoryCap: 1, only: new Set(["m1", "m2"]) });
  assert.deepEqual(rest.items, full.items.slice(1));
  assert.equal(rest.totalBytes, 2 * MB);
});

const offer = (sources: PlanSource[], more: Partial<Parameters<typeof offerRecovery>[0]> = {}) =>
  offerRecovery({ ...base(sources), kind: "folder", method: "directory", folderPicker: true, nativeDownloads: false, ...more });

test("a blocked phone gallery offers the browser's downloads when they are on, and words when they are not", () => {
  const huge = gallery(4000);
  const none = { savePicker: false, folderPicker: false };
  const on = offer(huge, { ...none, nativeDownloads: true });
  assert.deepEqual([on.zip, on.native, on.tooLargeToZip], [null, true, true]);
  assert.match(recoveryCopy(on, { saved: 0, skipped: 0 }).lines.join(" "), /one at a time/);
  const off = offer(huge, none);
  assert.deepEqual([off.zip, off.native, off.tooLargeToZip], [null, false, true]);
  assert.match(recoveryCopy(off, { saved: 0, skipped: 0 }).lines.join(" "), /Select fewer photos, or open the gallery on a computer/);
});

test("no guest is ever left without a next step", () => {
  const kinds: RecoveryKind[] = ["folder", "lost", "files", "zip", "diskFull"];
  const flags = [true, false];
  for (const n of [1, 1000, 4000, 20000]) {
    const sources = gallery(n);
    for (const kind of kinds)
      for (const folderPicker of flags)
        for (const savePicker of flags)
          for (const permissionRefused of flags)
            for (const nativeDownloads of flags) {
              const method = kind === "zip" ? "streamZip" : "directory";
              const r = offer(sources, { kind, method, folderPicker, savePicker, permissionRefused, nativeDownloads });
              const words = recoveryCopy(r, { saved: 0, skipped: 0 }).lines.join(" ");
              assert.ok(r.folder || r.zip || r.native || /open the gallery on a computer/.test(words));
              if (r.zip) assert.ok(r.zip.canProceed);
            }
  }
});

test("a full disk never switches method", () => {
  const folder = offer(gallery(5), { kind: "diskFull" });
  assert.ok(folder.folder);
  assert.equal(folder.zip, null);
  assert.equal(folder.native, false);
  const zip = offer(gallery(5), { kind: "diskFull", method: "streamZip" });
  assert.equal(zip.folder, null);
  assert.equal(zip.zip?.method, "streamZip");
});

test("the kind follows the stop reason, not an error name", () => {
  const stop = { permissionRefused: false, step: "open", error: "WhateverError" } as const;
  assert.equal(recoveryKind("directory", { ...stop, kind: "unusable" }), "folder");
  assert.equal(recoveryKind("directory", { ...stop, kind: "lost" }), "lost");
  assert.equal(recoveryKind("directory"), "files");
  assert.equal(recoveryKind("streamZip", { ...stop, kind: "unusable" }), "zip");
  assert.equal(recoveryKind("streamZip", { ...stop, kind: "diskFull" }), "diskFull");
});

test("the counts shown add up", () => {
  const all = gallery(10);
  const only = new Set(["m7", "m8", "m9"]);
  const r = offer(all, { kind: "lost", only });
  assert.equal(r.remaining, 3);
  assert.equal(recoveryCopy(r, { saved: 5, skipped: 2, folderName: "Wedding" }).lines[0], "7 photos saved in “Wedding”. 3 photos still to save.");
});

test("the browser-download flag decides the rescue, on and off", async () => {
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const ua = (userAgent: string) =>
    Object.defineProperty(globalThis, "navigator", { value: { userAgent }, configurable: true });
  const load = async (flag: string | undefined, tag: string) => {
    if (flag === undefined) delete process.env.NEXT_PUBLIC_NATIVE_PHOTO_DOWNLOAD;
    else process.env.NEXT_PUBLIC_NATIVE_PHOTO_DOWNLOAD = flag;
    return (await import(`../media-actions.ts?${tag}`)) as typeof import("../media-actions.ts");
  };
  try {
    ua("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36");
    const huge = gallery(4000);
    for (const [flag, expected] of [["1", true], [undefined, false]] as const) {
      const { canDownloadNatively } = await load(flag, `native-${flag}`);
      assert.equal(canDownloadNatively(), expected);
      const r = offer(huge, { savePicker: false, nativeDownloads: canDownloadNatively() });
      assert.equal(r.native, expected);
      assert.ok(r.folder, "another folder is offered either way");
    }
    ua("Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/150 Mobile Safari/537.36 Instagram 337.0");
    assert.equal((await load("1", "native-inapp")).canDownloadNatively(), false);
  } finally {
    delete process.env.NEXT_PUBLIC_NATIVE_PHOTO_DOWNLOAD;
    if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  }
});
