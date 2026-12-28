/**
 * Uploads must survive the browser losing its database mid-run, which Safari
 * does to open pages. The real engine, journal and storage code run here; only
 * the network, the image work and IndexedDB itself are stood in for.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

/* ── a small IndexedDB whose connections can be cut ───────────────── */

type Row = { id: string; bookingId: string; status: string };
const rows = new Map<string, Row>();
const connections: FakeDb[] = [];
let canOpen = true;
let opens = 0;

const lost = () => new DOMException("The database connection is closing.", "InvalidStateError");

type Req = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void; onupgradeneeded?: () => void };

class FakeDb {
  dead = false;
  onclose: (() => void) | null = null;
  objectStoreNames = { contains: () => true };
  close() {
    this.dead = true;
  }
  transaction() {
    if (this.dead) throw lost();
    const tx: { oncomplete?: () => void; onabort?: () => void; error: unknown; abort: () => void; objectStore: () => unknown } = {
      error: null,
      abort: () => tx.onabort?.(),
      objectStore: () => store,
    };
    let open = 0;
    const request = (work: () => unknown): Req => {
      const req: Req = {};
      open++;
      setTimeout(() => {
        req.result = structuredClone(work());
        req.onsuccess?.();
        // Like the real thing: done once a turn passes with nothing pending.
        setTimeout(() => {
          if (--open === 0) tx.oncomplete?.();
        }, 0);
      }, 0);
      return req;
    };
    const ofBooking = (bookingId: string) => [...rows.values()].filter((r) => r.bookingId === bookingId);
    const store = {
      put: (r: Row) => {
        const copy = structuredClone(r);
        return request(() => rows.set(copy.id, copy) && copy.id);
      },
      delete: (id: string) => request(() => rows.delete(id)),
      index: () => ({
        getAll: (b: string) => request(() => ofBooking(b)),
        getAllKeys: (b: string) => request(() => ofBooking(b).map((r) => r.id)),
      }),
    };
    return tx;
  }
}

function cutConnections() {
  for (const db of connections) db.dead = true;
}

Object.assign(globalThis, {
  indexedDB: {
    open: () => {
      opens++;
      const req: Req = {};
      setTimeout(() => {
        if (!canOpen) {
          req.error = new DOMException("Connection to Indexed Database server lost", "UnknownError");
          req.onerror?.();
          return;
        }
        const db = new FakeDb();
        connections.push(db);
        req.result = db;
        req.onsuccess?.();
      }, 0);
      return req;
    },
  },
});

/* ── the backend ──────────────────────────────────────────────────── */

const backend = {
  uploaded: 0,
  gallery: new Set<string>(),
  onUpload: () => {},
  refuseSave: false,
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

Object.assign(globalThis, {
  __apiStub: {
    presignUploads: async (_b: string, files: Array<{ filename: string }>) => ({
      uploads: files.map((f) => ({
        key: `k/${f.filename}`,
        presigned_url: `https://storage.test/${f.filename}`,
        public_url: `https://cdn.test/${f.filename}`,
        content_type: "image/jpeg",
      })),
    }),
    putBlobToPresignedUrl: async () => {
      await wait(2);
      backend.uploaded++;
      backend.onUpload();
    },
    createMediaBatch: async (_b: string, items: Array<{ media_id: string }>) => {
      if (backend.refuseSave) throw Object.assign(new Error("refused"), { status: 400 });
      for (const it of items) backend.gallery.add(it.media_id);
      return {};
    },
  },
});

const API = `
export class ApiError extends Error { constructor(m, status, body) { super(m); this.status = status; this.body = body; } }
export class R2PutError extends Error {}
const s = globalThis.__apiStub;
export const presignUploads = s.presignUploads, putBlobToPresignedUrl = s.putBlobToPresignedUrl, createMediaBatch = s.createMediaBatch;
export const createUploadSession = async () => ({ upload_session_id: "session-1" });
export const endUploadSession = async () => ({});
export const getUploadedMediaIds = async () => [];
export const getWatermarkPresets = async () => ({ presets: [] });
export const isPhotoCapExceeded = () => false, isStorageLimitExceeded = () => false, getApiPhotoCap = () => null;
const unused = async () => { throw new Error("not part of this test"); };
export { unused as abortArchiveMultipart, unused as completeArchiveMultipart, unused as createArchiveMultipart, unused as createCustomFolder, unused as putArchiveBlob, unused as putArchivePart, unused as signArchiveParts };
`;
const COMPRESSOR = `
export class CompressorPool { size = 4; async run(file) { return { blob: new Blob([file.name]), width: 10, height: 10 }; } }
`;
const asModule = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });

type Resolve = (specifier: string, context: { parentURL?: string }) => unknown;
// Newer than this project's Node types.
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (specifier: string, context: { parentURL?: string }, next: Resolve) => unknown }) => void;
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/api") return asModule(API);
    if (specifier === "./compressor") return asModule(COMPRESSOR);
    if (specifier === "./watermark") return asModule("export class WatermarkRenderer {}");
    // The app's imports as the bundler resolves them: the "@/" alias and no extension.
    if (specifier.startsWith("@/")) return next(new URL(`../../${specifier.slice(2)}.ts`, import.meta.url).href, context);
    if (/^\.\.?\/.*(?<!\.ts)$/.test(specifier) && context.parentURL?.includes("/lib/")) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { UploadEngineCore } = await import("./engine.ts");
const { uploadFailureOf } = await import("../upload-failure.ts");

/* ── the tests ────────────────────────────────────────────────────── */

const PHOTOS = 60;
const photos = (n = PHOTOS) =>
  Array.from({ length: n }, (_, i) => ({
    file: new File([`photo ${i}`], `IMG_${i}.jpg`, { type: "image/jpeg", lastModified: 1_700_000_000_000 + i }),
    customFolderId: "folder-1",
    folderName: "Folder",
  }));

const unhandled: unknown[] = [];
process.on("unhandledRejection", (err) => unhandled.push(err));

const log = { log: console.log, warn: console.warn, error: console.error };
let booking = 0;
let engine: InstanceType<typeof UploadEngineCore>;

beforeEach(() => {
  // The engine narrates every photo; keep the test output readable.
  Object.assign(console, { log: () => {}, warn: () => {}, error: () => {} });
  rows.clear();
  canOpen = true;
  opens = 0;
  Object.assign(backend, { uploaded: 0, gallery: new Set(), onUpload: () => {}, refuseSave: false });
  engine = new UploadEngineCore(`booking-${++booking}`);
});

afterEach(async () => {
  await wait(20);
  Object.assign(console, log);
  assert.deepEqual(unhandled.splice(0), [], "nothing may reject unhandled");
});

/** Lose the database once `after` photos are in storage. */
function loseDatabase(after: number, comesBack: boolean) {
  backend.onUpload = () => {
    if (backend.uploaded !== after) return;
    canOpen = comesBack;
    cutConnections();
  };
}

test("with a healthy database every photo is saved and the log is emptied", async () => {
  await engine.run(photos(), "2560", false);
  assert.equal(backend.gallery.size, PHOTOS);
  assert.equal(rows.size, 0);
  const { saved, journal } = engine.getOutcome();
  assert.deepEqual({ saved, journal }, { saved: PHOTOS, journal: null });
});

test("a connection cut mid-upload is reopened and every photo is saved", async () => {
  await engine.listResumable(); // connected before the count starts
  opens = 0;
  loseDatabase(10, true);
  await engine.run(photos(), "2560", false);
  assert.equal(backend.uploaded, PHOTOS);
  assert.equal(backend.gallery.size, PHOTOS);
  assert.ok(opens >= 1, "a new connection was opened");
  const { saved, journal } = engine.getOutcome();
  assert.equal(saved, PHOTOS);
  assert.deepEqual(journal, { reason: "InvalidStateError", recovered: true }, "the drop is still reported");
  assert.equal(engine.getState().metadataSaveError, null);
  assert.equal(rows.size, 0, "the new connection caught up");
});

test("a database that never comes back costs no photo", async () => {
  loseDatabase(10, false);
  await engine.run(photos(), "2560", false);
  assert.equal(backend.gallery.size, PHOTOS);
  const { saved, journal, records } = engine.getOutcome();
  assert.equal(saved, PHOTOS);
  assert.equal(journal?.recovered, false);
  assert.equal(uploadFailureOf(records, 0, false), null);
});

test("a database that never opens at all costs no photo", async () => {
  canOpen = false;
  await engine.run(photos(5), "2560", false);
  assert.equal(backend.gallery.size, 5);
});

test("photos the gallery refused are reported, and Try again saves them without a second upload", async () => {
  loseDatabase(10, false);
  backend.refuseSave = true;
  await engine.run(photos(), "2560", false);

  const refused = engine.getOutcome();
  assert.equal(refused.saved, 0);
  assert.notEqual(engine.getState().metadataSaveError, null);
  assert.equal(uploadFailureOf(refused.records, 0, true)?.notSaved, PHOTOS);

  // The database is back by now, still holding what it knew when it was lost.
  canOpen = true;
  backend.refuseSave = false;
  await engine.retryMetadataSave();
  assert.equal(backend.gallery.size, PHOTOS);
  assert.equal(backend.uploaded, PHOTOS);
  assert.equal(engine.getOutcome().saved, PHOTOS);
  assert.equal(engine.getState().metadataSaveError, null);
});

test("photos in storage are saved by the next page when this one closes first", async () => {
  loseDatabase(10, true);
  backend.refuseSave = true;
  await engine.run(photos(), "2560", false);
  assert.equal(rows.size, PHOTOS);

  backend.refuseSave = false;
  const reopened = new UploadEngineCore(`booking-${booking}`);
  assert.equal((await reopened.listResumable()).filter((r) => r.status === "uploaded").length, PHOTOS);
  await reopened.resumePendingMetadata();
  assert.equal(backend.gallery.size, PHOTOS);
  assert.equal(backend.uploaded, PHOTOS);
});
