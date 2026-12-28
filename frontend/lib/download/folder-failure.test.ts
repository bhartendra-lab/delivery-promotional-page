import { test } from "node:test";
import assert from "node:assert/strict";
import { runDirectoryDownload, scanExisting, countSkippable, type EngineResult } from "./engines.ts";
import { FOLDER_STRIKE_LIMIT } from "./failure-step.ts";
import type { PlanItem } from "./plan.ts";
import { domError, droppedMidway, fakeFolder, ok, photo, photos, withFetch } from "./fake-folder.ts";

const ids = (items: PlanItem[]) => items.map((i) => i.mediaId);

/** The engine with its pauses taken out. */
const save = (
  folder: ReturnType<typeof fakeFolder>,
  items: PlanItem[],
  more: Partial<Parameters<typeof runDirectoryDownload>[0]> = {},
): Promise<EngineResult> =>
  runDirectoryDownload({
    dir: folder.dir,
    items,
    signal: new AbortController().signal,
    sweepPauseMs: 0,
    retryPauseMs: 0,
    ...more,
  });

/** What the flow does: scan first, then save. */
const scanAndSave = async (folder: ReturnType<typeof fakeFolder>, items: PlanItem[]) =>
  save(folder, items, { existing: await scanExisting(folder.dir, items) });

for (const name of ["TypeMismatchError", "NoModificationAllowedError", "SomethingNobodyHasSeenError"]) {
  for (const at of ["open", "createWritable"] as const) {
    test(`${name} from ${at} stops early, fetching no photos`, () =>
      withFetch(ok, async (fetches) => {
        const folder = fakeFolder({ faults: { [at]: () => domError(name) } });
        const items = photos(18);
        const result = await save(folder, items);
        assert.equal(fetches(), 0);
        assert.equal(result.stopped?.kind, "unusable");
        assert.equal(result.stopped?.step, "open");
        assert.match(result.stopped!.error, new RegExp(name));
        assert.equal(result.stopped?.permissionRefused, false);
        assert.deepEqual(result.savedIds, []);
        assert.deepEqual(result.unsavedIds, ids(items));
        assert.equal(result.failedUrl, undefined, "a folder failure must not send the reporter to probe a photo");
        assert.deepEqual(folder.listing(), {}, "nothing left behind");
        assert.equal(new Set(folder.opened).size, FOLDER_STRIKE_LIMIT);
      }));
  }
}

for (const count of [1, 2]) {
  test(`a selection of ${count} in a bad folder is still called unusable`, () =>
    withFetch(ok, async (fetches) => {
      const folder = fakeFolder({ faults: { open: () => domError("TypeMismatchError") } });
      const result = await save(folder, photos(count));
      assert.equal(result.stopped?.kind, "unusable");
      assert.equal(result.unsavedIds?.length, count);
      assert.equal(fetches(), 0);
    }));
}

test("a folder that opens files but cannot write or close them is unusable too", async () => {
  for (const at of ["write", "close"] as const) {
    await withFetch(ok, async () => {
      const folder = fakeFolder({ faults: { [at]: () => domError("UnknownError") } });
      const result = await save(folder, photos(10));
      assert.equal(result.stopped?.kind, "unusable");
      assert.equal(result.stopped?.step, at);
      assert.equal(result.unsavedIds?.length, 10);
      assert.deepEqual(folder.listing(), {});
    });
  }
});

test("one locked file among many: the rest still save", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({
      faults: { createWritable: (p) => p === "m4.jpg" && domError("NoModificationAllowedError") },
    });
    const result = await save(folder, photos(12));
    assert.equal(result.stopped, undefined);
    assert.equal(result.saved, 11);
    assert.equal(result.failed, 1);
    assert.deepEqual(result.unsavedIds, ["m4"]);
    assert.deepEqual(result.fileFailedIds, ["m4"]);
  }));

test("a locked first photo does not condemn the folder", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ faults: { open: (p) => p === "m0.jpg" && domError("NoModificationAllowedError") } });
    const result = await save(folder, photos(6));
    assert.equal(result.stopped, undefined);
    assert.equal(result.saved, 5);
  }));

test("a file locked for a moment is saved by the retry", () =>
  withFetch(ok, async () => {
    let tries = 0;
    const folder = fakeFolder({
      faults: { createWritable: () => (tries++ === 0 ? domError("InvalidStateError") : null) },
    });
    const result = await save(folder, photos(1));
    assert.equal(result.saved, 1);
    assert.equal(result.stopped, undefined);
  }));

test("a connection that drops mid-photo is retried and never blamed on the folder", () =>
  withFetch(
    (_id, nth) => (nth <= 2 ? droppedMidway() : ok()),
    async () => {
      const folder = fakeFolder();
      const result = await save(folder, photos(6));
      assert.equal(result.saved, 6);
      assert.equal(result.stopped, undefined);
      assert.deepEqual(Object.values(folder.listing()), [3, 3, 3, 3, 3, 3]);
    },
  ));

test("a dead network fails photos, not the folder", () =>
  withFetch(
    () => {
      throw new TypeError("Failed to fetch");
    },
    async () => {
      const folder = fakeFolder();
      const result = await save(folder, photos(5));
      assert.equal(result.stopped, undefined);
      assert.equal(result.failed, 5);
      assert.deepEqual(result.fileFailedIds, []);
      assert.equal(result.failedStep, "fetch");
      assert.ok(result.failedUrl);
      assert.deepEqual(folder.listing(), {});
    },
  ));

test("an AbortError the guest did not ask for is a file failure, not a cancel", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ faults: { close: () => domError("AbortError") } });
    const result = await save(folder, photos(5));
    assert.equal(result.aborted, undefined);
    assert.equal(result.stopped?.kind, "unusable");
    assert.equal(result.stopped?.step, "close");
  }));

test("a folder lost midway keeps what was saved and returns only the rest", () =>
  withFetch(ok, async (fetches) => {
    let closed = 0;
    const folder = fakeFolder({ faults: { open: () => closed >= 7 && domError("NotFoundError") } });
    const items = photos(40);
    const result = await save(folder, items, { onProgress: () => (closed += 1) });
    assert.equal(result.stopped?.kind, "lost");
    assert.ok(result.saved >= 7 && result.saved < 12);
    assert.equal(result.saved, result.savedIds?.length);
    assert.deepEqual([...result.savedIds!, ...result.unsavedIds!].sort(), ids(items).sort());
    assert.ok(fetches() < 15, `fetched ${fetches()}`);
  }));

test("scattered locked files never add up to a lost folder", () =>
  withFetch(ok, async () => {
    const locked = new Set(["m5.jpg", "m10.jpg", "m15.jpg", "m20.jpg"]);
    const folder = fakeFolder({ faults: { open: (p) => locked.has(p) && domError("NoModificationAllowedError") } });
    const result = await save(folder, photos(24), { concurrency: 1 });
    assert.equal(result.stopped, undefined);
    assert.equal(result.saved, 20);
    assert.equal(result.failed, 4);
  }));

for (const at of ["createWritable", "write", "close"] as const) {
  test(`a full disk at ${at} stops at once and says so`, () =>
    withFetch(ok, async (fetches) => {
      let done = 0;
      const folder = fakeFolder({ faults: { [at]: () => done >= 2 && domError("QuotaExceededError") } });
      const result = await save(folder, photos(30), { onProgress: () => (done += 1) });
      assert.equal(result.stopped?.kind, "diskFull");
      assert.equal(result.saved + result.unsavedIds!.length, 30);
      assert.ok(result.saved >= 2);
      assert.ok(fetches() < 12);
    }));
}

test("a full disk is known by name even when it is not a DOMException", () =>
  withFetch(ok, async () => {
    const full = Object.assign(new Error("no room"), { name: "QuotaExceededError" });
    const result = await save(fakeFolder({ faults: { write: () => full } }), photos(5));
    assert.equal(result.stopped?.kind, "diskFull");
  }));

test("permission refused stops on the first photo", () =>
  withFetch(ok, async (fetches) => {
    const folder = fakeFolder({ faults: { open: () => domError("NotAllowedError") } });
    const result = await save(folder, photos(9));
    assert.equal(result.stopped?.kind, "unusable");
    assert.equal(result.stopped?.permissionRefused, true);
    assert.equal(folder.opened.length, 1);
    assert.equal(fetches(), 0);
  }));

test("a cancel is never a failure and lists what was not saved", async () => {
  const ctrl = new AbortController();
  await withFetch(
    (id) => {
      if (id === "m3") ctrl.abort();
      return ok();
    },
    async () => {
      const folder = fakeFolder();
      const result = await save(folder, photos(20), { signal: ctrl.signal });
      assert.equal(result.aborted, true);
      assert.equal(result.stopped, undefined);
      assert.equal(result.failed, 0);
      assert.equal(result.savedIds!.length + result.unsavedIds!.length, 20);
      assert.ok(!Object.values(folder.listing()).includes(0), "no empty files left behind");
    },
  );
});

test("the folder is only worth remembering once a photo is in it", () =>
  withFetch(ok, async () => {
    let told = 0;
    const onFirstSave = () => void (told += 1);
    await save(fakeFolder({ faults: { open: () => domError("TypeMismatchError") } }), photos(5), { onFirstSave });
    assert.equal(told, 0);
    await save(fakeFolder(), photos(5), { onFirstSave });
    assert.equal(told, 1);
  }));

/* ── The guest's own files ───────────────────────────────────────────────── */

test("a file already in the folder survives a failed download", async () => {
  const cases: [string, () => Response][] = [
    ["dead network", () => { throw new TypeError("Failed to fetch"); }],
    ["missing photo", () => new Response("", { status: 404 })],
    ["dropped connection", droppedMidway],
  ];
  for (const [label, answer] of cases) {
    await withFetch(answer, async () => {
      const folder = fakeFolder({ files: { "m0.jpg": 50 } });
      const result = await scanAndSave(folder, photos(1));
      assert.equal(result.failed, 1, label);
      assert.deepEqual(folder.listing(), { "m0.jpg": 50 }, label);
      assert.ok(folder.untouched("m0.jpg"), label);
    });
  }
  await withFetch(ok, async () => {
    const folder = fakeFolder({ files: { "m0.jpg": 50 }, faults: { close: () => domError("UnknownError") } });
    await scanAndSave(folder, photos(1));
    assert.deepEqual(folder.listing(), { "m0.jpg": 50 });
  });
});

test("a different-size original survives a successful save", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ files: { "m0.jpg": 50 } });
    const result = await scanAndSave(folder, photos(1));
    assert.equal(result.saved, 1);
    assert.deepEqual(folder.listing(), { "m0 (2).jpg": 3, "m0.jpg": 50 });
    assert.ok(folder.untouched("m0.jpg"));
  }));

test("a taken name is respected even when the folder could not be listed first", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ files: { "m0.jpg": 50, "m0 (2).jpg": 60 } });
    await save(folder, photos(1)); // no scan handed over
    assert.deepEqual(folder.listing(), { "m0 (2).jpg": 60, "m0 (3).jpg": 3, "m0.jpg": 50 });
  }));

test("a repeat run makes no extra copies when the size is known", () =>
  withFetch(ok, async (fetches) => {
    const items = [
      photo("a", { name: "P.jpg" }),
      photo("b", { name: "P (2).jpg" }), // the plan's own second "P.jpg"
      photo("c", { name: "P.jpg", folderName: "Haldi" }),
    ];
    const folder = fakeFolder({ files: { "P.jpg": 50, "Haldi/P.jpg": 40 } });
    const first = await scanAndSave(folder, items);
    assert.equal(first.saved, 3);
    const after = folder.listing();
    assert.deepEqual(after, { "Haldi/P (2).jpg": 3, "Haldi/P.jpg": 40, "P (2).jpg": 3, "P (3).jpg": 3, "P.jpg": 50 });

    const fetched = fetches();
    const existing = await scanExisting(folder.dir, items);
    assert.equal(countSkippable(items, existing), 3, "the modal promises what the engine does");
    const second = await save(folder, items, { existing });
    assert.equal(second.skipped, 3);
    assert.deepEqual(second.unsavedIds, []);
    // And when the scan came back with nothing, the files themselves are asked.
    const third = await save(folder, items);
    assert.equal(third.skipped, 3);
    assert.equal(fetches(), fetched);
    assert.deepEqual(folder.listing(), after);
  }));

test("a photo of unknown size never counts as already saved, and never overwrites", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ files: { "m0.jpg": 3 } });
    const items = [photo("m0", { bytesEstimated: true })];
    assert.equal(countSkippable(items, await scanExisting(folder.dir, items)), 0);
    await scanAndSave(folder, items);
    assert.ok(folder.untouched("m0.jpg"));
    assert.deepEqual(folder.listing(), { "m0 (2).jpg": 3, "m0.jpg": 3 });
  }));

test("a 0 byte leftover is repaired in place", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ files: { "m0.jpg": 0 } });
    const result = await scanAndSave(folder, photos(1));
    assert.equal(result.saved, 1);
    assert.deepEqual(folder.listing(), { "m0.jpg": 3 });
  }));

test("photos saved flat are recognised on a repeat run too", () =>
  withFetch(ok, async () => {
    const folder = fakeFolder({ faults: { folder: () => domError("NotAllowedError") } });
    const items = [photo("a", { name: "P.jpg", folderName: "Haldi" }), photo("b", { name: "P.jpg" })];
    await scanAndSave(folder, items);
    assert.deepEqual(folder.listing(), { "Haldi - P.jpg": 3, "P.jpg": 3 });
    const again = await scanAndSave(folder, items);
    assert.equal(again.skipped, 2);
    assert.deepEqual(folder.listing(), { "Haldi - P.jpg": 3, "P.jpg": 3 });
  }));

test("our own empty file that could not be cleaned up is reused, not copied around", () =>
  withFetch(
    (_id, nth) => {
      if (nth === 1) throw new TypeError("Failed to fetch");
      return ok();
    },
    async () => {
      const folder = fakeFolder({ faults: { remove: () => domError("InvalidStateError") } });
      await save(folder, photos(1));
      assert.deepEqual(folder.listing(), { "m0.jpg": 3 });
    },
  ));

test("names settled by the first method stay fixed for the photos that move on", () =>
  withFetch(ok, async () => {
    // Two camera originals with one name AND one size: the case where a name
    // worked out afresh for the second would look "already saved".
    const items = [photo("a"), photo("b")].map((i) => ({ ...i, needsArchiveUrl: true }));
    const resolveArchiveUrls = async (wanted: PlanItem[]) =>
      new Map(wanted.map((i) => [i.mediaId, { url: i.url, name: "DSC_1.NEF" }]));
    const folder = fakeFolder({ faults: { open: (p) => p.includes("(2)") && domError("UnknownError") } });
    const first = await save(folder, items, { resolveArchiveUrls });
    assert.deepEqual(first.unsavedIds, ["b"]);

    const sameFolder = fakeFolder({ files: folder.listing() });
    const second = await save(sameFolder, [items[1]], { resolveArchiveUrls, fixedNames: first.names });
    assert.equal(second.saved, 1);
    assert.deepEqual(sameFolder.listing(), { "DSC_1 (2).NEF": 3, "DSC_1.NEF": 3 });
  }));

test("leftovers sent back into the same folder are not mistaken for photos already saved there", () =>
  withFetch(ok, async () => {
    // The guest's own P.jpg pushed photo "a" on to "P (3)": "P (2)" is photo b's.
    const items = [photo("a", { name: "P.jpg" }), photo("b", { name: "P (2).jpg" })];
    const folder = fakeFolder({ files: { "P.jpg": 50 }, faults: { open: (p) => p === "P (3).jpg" && domError("UnknownError") } });
    const first = await save(folder, items);
    assert.deepEqual(first.unsavedIds, ["a"]);
    const again = fakeFolder({ files: folder.listing() });
    const second = await save(again, [items[0]], { fixedNames: first.names });
    assert.equal(second.saved, 1);
    assert.deepEqual(again.listing(), { "P (2).jpg": 3, "P (3).jpg": 3, "P.jpg": 50 });
  }));
