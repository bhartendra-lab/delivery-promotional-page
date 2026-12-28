/**
 * IndexedDB-backed upload state store. Raw IDB (no library) — the surface area
 * is small enough that adding a 30KB dependency isn't worth it.
 *
 * Schema:
 *   DB  : "vyavasth_uploads"           v1
 *   OS  : "files"                       keyPath="id"
 *   IDX : "by_booking"                  bookingId
 *   IDX : "by_booking_status"           [bookingId, status]
 */

import type { UploadRecord } from "./types.ts";

const DB_NAME = "vyavasth_uploads";
const DB_VERSION = 1;
const STORE = "files";

/** A dead connection can leave a request that never answers at all, so both waits are bounded. */
const OPEN_TIMEOUT_MS = 5_000;
const TXN_TIMEOUT_MS = 15_000;

let dbPromise: Promise<IDBDatabase> | null = null;

/** Drop the cached connection so the next call opens a new one. */
function forgetDb(opened: Promise<IDBDatabase>): void {
  if (dbPromise === opened) dbPromise = null;
}

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException(`${what} timed out`, "TimeoutError")), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB not available in this environment"));
  }
  if (dbPromise) return dbPromise;
  const opened: Promise<IDBDatabase> = withTimeout(
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("by_booking", "bookingId", { unique: false });
          store.createIndex("by_booking_status", ["bookingId", "status"], { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // The browser closed it under us (Safari does this to open pages).
        db.onclose = () => forgetDb(opened);
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error("Failed to open IDB"));
    }),
    OPEN_TIMEOUT_MS,
    "Opening IDB",
  );
  dbPromise = opened;
  // A failed open is not remembered either: the next call tries again.
  opened.catch(() => forgetDb(opened));
  return opened;
}

/**
 * Run one transaction. The connection may have died since it was opened, and
 * nothing says so until it is used, so a failure drops it: the next call opens
 * a new one. Trying again is the caller's choice (see journal.ts).
 */
async function txn<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => Promise<T> | T): Promise<T> {
  const opened = openDb();
  const db = await opened;
  try {
    return await withTimeout(
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const store = tx.objectStore(STORE);
        let result: T;
        Promise.resolve(fn(store))
          .then((r) => {
            result = r;
          })
          .catch((err) => {
            reject(err);
            try {
              tx.abort();
            } catch {
              /* already finished or its connection is gone */
            }
          });
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error ?? new Error("IDB transaction failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IDB transaction aborted"));
      }),
      TXN_TIMEOUT_MS,
      "IDB transaction",
    );
  } catch (err) {
    forgetDb(opened);
    try {
      db.close();
    } catch {
      /* already closed */
    }
    throw err;
  }
}

function reqAsPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IDB request failed"));
  });
}

// The record id rule lives in fingerprint.ts (pure, shared with the Studio app's Locate Originals).
export { makeFingerprint, makeRecordId, type FingerprintableFile } from "./fingerprint.ts";

/** Write many records in a single IDB transaction (fast startup for large batches). */
export async function putRecords(records: UploadRecord[]): Promise<void> {
  if (records.length === 0) return;
  await txn("readwrite", async (store) => {
    for (const record of records) {
      await reqAsPromise(store.put(record));
    }
  });
}

export async function listByBooking(bookingId: string): Promise<UploadRecord[]> {
  return txn("readonly", (store) => {
    const idx = store.index("by_booking");
    return reqAsPromise(idx.getAll(bookingId) as IDBRequest<UploadRecord[]>);
  });
}

export async function clearBooking(bookingId: string): Promise<void> {
  await txn("readwrite", async (store) => {
    const idx = store.index("by_booking");
    const keys = await reqAsPromise(idx.getAllKeys(bookingId) as IDBRequest<IDBValidKey[]>);
    await Promise.all(keys.map((k) => reqAsPromise(store.delete(k))));
  });
}
