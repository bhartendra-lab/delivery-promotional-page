import { test } from "node:test";
import assert from "node:assert/strict";
import { domError, fakeFolder, ok, photo, photos, withFetch } from "./fake-folder.ts";
import { runFolderAttempt } from "./folder-run.ts";
import { runZipDownload } from "./engines.ts";
import { planZipFallback } from "./recovery.ts";
import { createRunTotals } from "./run-totals.ts";
import type { PlanSource } from "./plan.ts";

function attempt(folder: ReturnType<typeof fakeFolder>, items = photos(6)) {
  const calls: string[] = [];
  const note = (name: string) => () => void calls.push(name);
  return runFolderAttempt({
    dir: folder.dir,
    items,
    signal: new AbortController().signal,
    sweepPauseMs: 0,
    retryPauseMs: 0,
    memory: {
      rememberFolder: note("remember folder"),
      forgetFolder: note("forget folder"),
      rememberRefusal: note("remember refusal"),
      forgetRefusal: note("forget refusal"),
    },
  }).then((result) => ({ result, calls }));
}

test("a good folder is remembered, and clears an earlier refusal", () =>
  withFetch(ok, async () => {
    assert.deepEqual((await attempt(fakeFolder())).calls, ["remember folder", "forget refusal"]);
  }));

test("a bad folder is forgotten without marking the browser", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ faults: { open: () => domError("TypeMismatchError") } });
    assert.deepEqual((await attempt(folder)).calls, ["forget folder"]);
  }));

test("only a permission refusal marks the browser, and only when nothing was saved", () =>
  withFetch(ok, async () => {
    const refused = fakeFolder({ faults: { open: () => domError("NotAllowedError") } });
    assert.deepEqual((await attempt(refused)).calls, ["forget folder", "remember refusal"]);
    let written = 0;
    const revoked = fakeFolder({ faults: { open: () => written++ > 4 && domError("NotAllowedError") } });
    const { result, calls } = await attempt(revoked);
    assert.equal(result.stopped?.kind, "lost");
    assert.deepEqual(calls, ["remember folder", "forget refusal"]);
  }));

test("a full disk and a dead network leave the folder's record alone", () =>
  withFetch(ok, async () => {
    const full = fakeFolder({ faults: { write: () => domError("QuotaExceededError") } });
    assert.deepEqual((await attempt(full)).calls, []);
  }).then(() =>
    withFetch(
      () => {
        throw new TypeError("Failed to fetch");
      },
      async () => assert.deepEqual((await attempt(fakeFolder())).calls, []),
    ),
  ));

test("folder lost midway, then a ZIP: only the unsaved photos move on and the totals add up", () =>
  withFetch(ok, async (fetches) => {
    let opened = 0;
    const folder = fakeFolder({
      files: { "m1.jpg": 3 }, // one already there
      faults: { open: () => ++opened > 12 && domError("NotFoundError") },
    });
    const items = Array.from({ length: 20 }, (_, i) => photo(`m${i}`));
    const sources: PlanSource[] = items.map((i) => ({ mediaId: i.mediaId, url: i.url, name: i.name, bytes: i.bytes }));
    const totals = createRunTotals(items.map((i) => i.mediaId));

    const { result: first } = await attempt(folder, items);
    totals.add(items.map((i) => i.mediaId), first);
    assert.equal(first.stopped?.kind, "lost");
    assert.equal(first.skipped, 1);
    assert.ok(first.saved > 0);

    const plan = planZipFallback({
      sources, only: new Set(first.unsavedIds), tier: "2560", memoryCap: 1000,
      savePicker: true, permissionRefused: false, diskZipFailed: false,
    });
    assert.deepEqual(plan.items.map((i) => i.mediaId), first.unsavedIds);
    const before = fetches();
    const second = await runZipDownload({
      target: new WritableStream() as never,
      zipName: "x.zip", items: plan.items, concurrency: 2, signal: new AbortController().signal,
    });
    assert.equal(fetches() - before, plan.items.length);
    totals.add(plan.items.map((i) => i.mediaId), second);
    const sum = totals.summary();
    assert.equal(sum.saved + sum.skipped, 20);
    assert.deepEqual([sum.skipped, sum.failed, sum.unsavedIds], [1, 0, []]);
  }));
