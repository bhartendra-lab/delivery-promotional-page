import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runDirectoryDownload,
  runNativeDownloads,
  runZipDownload,
  type FsDirHandle,
} from "./engines.ts";
import type { PlanItem } from "./plan.ts";

const refusal = () =>
  new DOMException(
    "Failed to execute 'getDirectoryHandle' on 'FileSystemDirectoryHandle': The request is not allowed by the user agent or the platform in the current context.",
    "NotAllowedError",
  );

/** An in-memory folder. `refuseFolders` / `refuseFiles` reproduce Samsung
 *  Internet 30's refusals; `written` records "folder/name" of every file. */
function fakeDir({ refuseFolders = false, refuseFiles = false } = {}) {
  const written: string[] = [];
  const make = (path: string): FsDirHandle => ({
    kind: "directory",
    name: path || "Downloads",
    async *entries() {},
    async getDirectoryHandle(name: string) {
      if (refuseFolders) throw refusal();
      return make(`${path}${name}/`);
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      if (refuseFiles) throw refusal();
      if (!opts?.create) throw new DOMException("missing", "NotFoundError");
      return {
        kind: "file" as const,
        name,
        getFile: async () => new File([], name),
        createWritable: async () => {
          const stream = new WritableStream<Uint8Array>({
            close() {
              written.push(`${path}${name}`);
            },
          });
          return Object.assign(stream, {
            write: async () => {},
            close: async () => {},
            abort: async () => {},
          }) as unknown as import("./engines.ts").FsWritable;
        },
      };
    },
    async removeEntry() {},
  });
  return { dir: make(""), written };
}

const item = (mediaId: string, name: string, folderName = ""): PlanItem => ({
  mediaId,
  url: `https://media.example/${mediaId}.jpg`,
  needsArchiveUrl: false,
  name,
  folderName,
  bytes: 3,
  bytesEstimated: false,
  degraded: false,
});

const items = [item("a", "DSC_1.jpg", "Haldi"), item("b", "DSC_1.jpg", "Sangeet"), item("c", "DSC_1.jpg")];

function withFakeFetch(run: () => Promise<void>) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]))) as typeof fetch;
  return run().finally(() => {
    globalThis.fetch = real;
  });
}

test("photos keep their folders where the browser allows it", () =>
  withFakeFetch(async () => {
    const { dir, written } = fakeDir();
    const result = await runDirectoryDownload({ dir, items, signal: new AbortController().signal });
    assert.equal(result.saved, 3);
    assert.deepEqual(written.sort(), ["DSC_1.jpg", "Haldi/DSC_1.jpg", "Sangeet/DSC_1.jpg"]);
  }));

test("a refused subfolder saves its photos flat, under names that can't collide", () =>
  withFakeFetch(async () => {
    const { dir, written } = fakeDir({ refuseFolders: true });
    const result = await runDirectoryDownload({ dir, items, signal: new AbortController().signal });
    assert.equal(result.saved, 3);
    assert.equal(result.failed, 0);
    assert.deepEqual(written.sort(), ["DSC_1.jpg", "Haldi - DSC_1.jpg", "Sangeet - DSC_1.jpg"]);
  }));

test("a browser that refuses to write files at all stops the run and hands every photo back", () =>
  withFakeFetch(async () => {
    const { dir } = fakeDir({ refuseFolders: true, refuseFiles: true });
    const result = await runDirectoryDownload({ dir, items, signal: new AbortController().signal });
    assert.equal(result.stopped?.permissionRefused, true);
    assert.match(result.stopped!.error, /not allowed/);
    assert.deepEqual(result.unsavedIds, ["a", "b", "c"]);
  }));

test("a photo that fails twice on the network is retried, not counted as failed", async () => {
  const real = globalThis.fetch;
  const calls = new Map<string, number>();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const n = (calls.get(url.split("?")[0]) ?? 0) + 1;
    calls.set(url.split("?")[0], n);
    if (n <= 2) throw new TypeError("Failed to fetch");
    return new Response(new Uint8Array([1, 2, 3]));
  }) as typeof fetch;
  try {
    const { dir, written } = fakeDir();
    const result = await runDirectoryDownload({
      dir,
      items: [item("a", "DSC_1.jpg")],
      signal: new AbortController().signal,
    });
    assert.equal(result.saved, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(written, ["DSC_1.jpg"]);
  } finally {
    globalThis.fetch = real;
  }
});

test("a missing photo (404) is not retried", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    const { dir } = fakeDir();
    const result = await runDirectoryDownload({
      dir,
      items: [item("a", "DSC_1.jpg")],
      signal: new AbortController().signal,
    });
    assert.equal(result.failed, 1);
    assert.equal(calls, 1); // item URL has no cold-host rewrite, so a single request
  } finally {
    globalThis.fetch = real;
  }
});

test("cancelling an in-memory ZIP is a cancel, not a failure", async () => {
  const real = globalThis.fetch;
  const ctrl = new AbortController();
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 2) ctrl.abort(); // the Guest presses Cancel mid-run
    return new Response(new Uint8Array([1, 2, 3]));
  }) as typeof fetch;
  try {
    const result = await runZipDownload({
      target: null,
      zipName: "x.zip",
      items: [item("a", "1.jpg"), item("b", "2.jpg"), item("c", "3.jpg"), item("d", "4.jpg")],
      concurrency: 1,
      signal: ctrl.signal,
    });
    assert.equal(result.aborted, true);
  } finally {
    globalThis.fetch = real;
  }
});

test("a photo that runs out of attempts mid-run is saved by the end-of-run sweep", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    // Fails all four attempts of the main pass, then recovers.
    if (calls <= 4) throw new TypeError("Failed to fetch");
    return new Response(new Uint8Array([1, 2, 3]));
  }) as typeof fetch;
  try {
    const { dir, written } = fakeDir();
    const result = await runDirectoryDownload({
      dir,
      items: [item("a", "DSC_1.jpg")],
      signal: new AbortController().signal,
      sweepPauseMs: 0,
    });
    assert.equal(result.saved, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(result.failedIds, []);
    assert.deepEqual(written, ["DSC_1.jpg"]);
  } finally {
    globalThis.fetch = real;
  }
});

test("photos that still fail after the sweep are counted once and named in failedIds", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes("/b.jpg")) throw new TypeError("Failed to fetch");
    return new Response(new Uint8Array([1, 2, 3]));
  }) as typeof fetch;
  try {
    const { dir } = fakeDir();
    const result = await runDirectoryDownload({
      dir,
      items: [item("a", "1.jpg"), item("b", "2.jpg"), item("c", "3.jpg")],
      signal: new AbortController().signal,
      sweepPauseMs: 0,
    });
    assert.equal(result.saved, 2);
    assert.equal(result.failed, 1);
    assert.deepEqual(result.failedIds, ["b"]);
  } finally {
    globalThis.fetch = real;
  }
});

test("an in-memory ZIP names the photos it could not fetch", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes("/b.jpg")
      ? new Response("", { status: 403 })
      : new Response(new Uint8Array([1, 2, 3]))) as typeof fetch;
  const realCreate = URL.createObjectURL;
  URL.createObjectURL = () => "blob:test";
  const realDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ click() {}, remove() {} }),
    body: { appendChild() {} },
  };
  try {
    const result = await runZipDownload({
      target: null,
      zipName: "x.zip",
      items: [item("a", "1.jpg"), item("b", "2.jpg")],
      concurrency: 2,
      signal: new AbortController().signal,
    });
    assert.equal(result.saved, 1);
    assert.deepEqual(result.failedIds, ["b"]);
  } finally {
    globalThis.fetch = real;
    URL.createObjectURL = realCreate;
    (globalThis as { document?: unknown }).document = realDocument;
  }
});

test("the native rescue hands every photo to the browser, in order", async () => {
  const handed: string[] = [];
  const result = await runNativeDownloads({
    items: [item("a", "1.jpg"), item("b", "2.jpg"), item("c", "3.jpg")],
    signal: new AbortController().signal,
    trigger: (url) => handed.push(url),
    gapMs: 0,
  });
  assert.deepEqual(handed, [
    "https://media.example/a.jpg",
    "https://media.example/b.jpg",
    "https://media.example/c.jpg",
  ]);
  assert.equal(result.handedOff, 3);
  assert.equal(result.saved, 0); // the page cannot see a native download finish
});

test("the native rescue stops when cancelled", async () => {
  const ctrl = new AbortController();
  const handed: string[] = [];
  const result = await runNativeDownloads({
    items: [item("a", "1.jpg"), item("b", "2.jpg"), item("c", "3.jpg")],
    signal: ctrl.signal,
    trigger: (url) => {
      handed.push(url);
      ctrl.abort();
    },
    gapMs: 0,
  });
  assert.equal(handed.length, 1);
  assert.equal(result.aborted, true);
});
