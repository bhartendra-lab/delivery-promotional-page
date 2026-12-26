import { test } from "node:test";
import assert from "node:assert/strict";
import { openZipTarget, runZipDownload, type FsWritable } from "./engines.ts";
import { domError, droppedMidway, ok, photos, withFetch } from "./fake-folder.ts";

async function withPicker<T>(picker: unknown, run: () => Promise<T>): Promise<T> {
  const g = globalThis as { window?: unknown };
  const real = g.window;
  g.window = picker === undefined ? {} : { showSaveFilePicker: picker };
  try {
    return await run();
  } finally {
    g.window = real;
  }
}

test("only dismissing the save dialog is a cancel", async () => {
  const dismissed = async () => { throw domError("AbortError"); };
  assert.deepEqual(await withPicker(dismissed, () => openZipTarget("x.zip")), { cancelled: true });
  // The same error from the file itself is a failure.
  const badFile = async () => ({ createWritable: async () => { throw domError("AbortError"); } });
  assert.ok("error" in (await withPicker(badFile, () => openZipTarget("x.zip"))));
});

test("a ZIP target that cannot be opened is an error, never a silent 'no target'", async () => {
  const refused = async () => { throw domError("NotAllowedError"); };
  const unwritable = async () => ({ createWritable: async () => { throw domError("NoModificationAllowedError"); } });
  for (const picker of [undefined, refused, unwritable]) {
    const opened = await withPicker(picker, () => openZipTarget("x.zip"));
    assert.ok("error" in opened);
    assert.equal(opened.error.step, "open");
    assert.ok(!("target" in opened));
  }
});

const run = (target: WritableStream<Uint8Array>, signal = new AbortController().signal) =>
  runZipDownload({ target: target as FsWritable, zipName: "x.zip", items: photos(6), concurrency: 2, signal });

test("a ZIP that fails while writing to disk is blamed on the disk, and saves nothing", () =>
  withFetch(ok, async () => {
    let writes = 0;
    const midway = new WritableStream<Uint8Array>({
      write() {
        if (++writes > 4) throw domError("UnknownError");
      },
    });
    const result = await run(midway);
    assert.equal(result.stopped?.kind, "unusable");
    assert.equal(result.stopped?.step, "write");
    assert.equal(result.saved, 0);
    assert.equal(result.unsavedIds?.length, 6);
    assert.equal(result.failedUrl, undefined);

    const atClose = await run(new WritableStream({ close() { throw domError("AbortError"); } }));
    assert.equal(atClose.stopped?.step, "close");
    assert.equal(atClose.aborted, undefined);
  }));

test("a full disk while writing a ZIP is reported as exactly that", () =>
  withFetch(ok, async () => {
    const result = await run(new WritableStream({ write() { throw domError("QuotaExceededError"); } }));
    assert.equal(result.stopped?.kind, "diskFull");
  }));

test("a photo that drops mid-ZIP is retried, and the ZIP still lands", () =>
  withFetch(
    (id, nth) => (id === "m2" && nth === 1 ? droppedMidway() : ok()),
    async () => {
      const result = await run(new WritableStream());
      assert.equal(result.saved, 6);
      assert.deepEqual(result.unsavedIds, []);
    },
  ));

test("a cancelled ZIP saves nothing, however many photos were fetched", async () => {
  const ctrl = new AbortController();
  await withFetch(
    (id) => {
      if (id === "m4") ctrl.abort();
      return ok();
    },
    async () => {
      const result = await run(new WritableStream(), ctrl.signal);
      assert.equal(result.aborted, true);
      assert.equal(result.saved, 0);
      assert.equal(result.unsavedIds?.length, 6);
    },
  );
});
