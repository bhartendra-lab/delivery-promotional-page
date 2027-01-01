/**
 * The download engines. DUMB EXECUTORS — not one of them contains a
 * conditional about platform, tier or capability. They receive a plan (and,
 * where behaviour must vary, an explicit argument computed by `planDownload`)
 * and carry it out.
 *
 * Everything policy-shaped lives in `plan.ts`. If you find yourself reaching for
 * `isIOS()` or `tier === "original"` in this file, the decision belongs there.
 *
 *   directory   — write each file into a chosen folder, streamed, no ZIP
 *   streamZip   — one ZIP streamed to disk
 *   memoryZip   — one ZIP built in RAM
 *   batchedZip  — memoryZip, once per part, each part user-initiated
 *   share       — fetch one set of photos as files for the native share sheet
 *   native      — hand each photo to the browser's download manager (the
 *                 rescue when the page cannot read photos at all)
 */

// Imported with the page, never on demand: fetched at the moment of the download,
// one dropped request on a weak network failed the whole ZIP (ChunkLoadError).
import { makeZip } from "client-zip";
import {
  coldFallback,
  fetchImageBlob,
  keyedForThisPage,
  streamToBlob,
  triggerBlobDownload,
  whenVisible,
} from "../media-actions.ts";
import { describeError, noteFailureReason } from "./failure.ts";
import {
  destinationHealth,
  during,
  isDiskFull,
  isFileStep,
  isPermissionRefusal,
  StepError,
  type DownloadStep,
  type StopReason,
} from "./failure-step.ts";
import { dedupeName, flattenedName, sanitiseFilename, type PlanItem } from "./plan.ts";
import { toShareFile } from "./share.ts";

/* ── File System Access types ────────────────────────────────────────────────
 *
 * Declared locally rather than imported from `lib/locate-originals/fsa.ts`: the
 * guest gallery bundle should not pull in a dashboard-only feature, and this
 * needs a writable that is a real `WritableStream` (so a response body can be
 * `pipeTo`'d straight into it) plus `abort`, which that wrapper does not model.
 */

export type FsWritable = WritableStream<Uint8Array> & {
  write(data: Blob | Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
};

export type FsFileHandle = {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsWritable>;
};

export type FsDirHandle = {
  kind: "directory";
  name: string;
  entries(): AsyncIterableIterator<[string, FsDirHandle | FsFileHandle]>;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void>;
  queryPermission?(opts: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(opts: { mode: "read" | "readwrite" }): Promise<PermissionState>;
};

type DirectoryPicker = (opts?: {
  mode?: "read" | "readwrite";
  id?: string;
}) => Promise<FsDirHandle>;

type SaveFilePicker = (opts: {
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable: () => Promise<FsWritable> }>;

/* ── Shared shapes ───────────────────────────────────────────────────────── */

/** Sentinel thrown to unwind a pipeline when the user stops a download. A
 *  DOMException so it reads the same as a fetch abort at every catch site. */
const ABORTED = new DOMException("Download cancelled", "AbortError");

export type DownloadProgress = {
  done: number;
  total: number;
  bytesDone: number;
  totalBytes: number;
  /** Bytes/second, null until enough has moved to mean anything. */
  throughput: number | null;
  /** Seconds remaining, null until throughput is measurable. */
  etaSeconds: number | null;
};

/** Media id -> the name (and folder) its file was given. */
export type SettledNames = ReadonlyMap<string, { folderName: string; name: string }>;

export type EngineResult = {
  saved: number;
  /** Already present in the target folder at the right size (directory only). */
  skipped: number;
  failed: number;
  /** The picker was dismissed before anything started. */
  cancelled?: boolean;
  /** Stopped mid-flight. */
  aborted?: boolean;
  /** Name of the folder written into (directory only). */
  folderName?: string;
  /** Why the `failed` photos failed — a few distinct reasons, for reporting. */
  failureReasons?: string[];
  /** One photo that failed, so a report can probe why. */
  failedUrl?: string;
  /** Media ids of the `failed` photos: tried, and given up on. */
  failedIds?: string[];
  savedIds?: string[];
  skippedIds?: string[];
  /** Every photo the guest still does not have, tried or not. This is what the
   *  next method works from, so it is exact however the run ended. */
  unsavedIds?: string[];
  /** The part of `failedIds` whose FILE could not be written (directory only). */
  fileFailedIds?: string[];
  /** The step the first failure happened at. */
  failedStep?: DownloadStep;
  /** Set when the destination stopped working and the run gave up on it. */
  stopped?: StopReason;
  /** The file name each photo was given (directory only). Handed to the next
   *  run so a smaller list cannot reuse a name — see `withResolvedUrls`. */
  names?: SettledNames;
  /** Photos handed to the browser's own download manager (native engine
   *  only). The page cannot see whether each one finished. */
  handedOff?: number;
};

/**
 * Mints real URLs for the items whose `needsArchiveUrl` is set. Injected rather
 * than called directly so the engines stay free of any notion of "tier": for a
 * web-tier download the caller passes nothing and every item already carries
 * its URL.
 *
 * Returning no entry for an item is not an error — it means the server declined
 * or has no archive object for it, and the item downloads its web copy instead
 * (the run-time twin of `planDownload`'s `degraded`).
 */
export type ArchiveUrlResolver = (
  items: PlanItem[],
  signal: AbortSignal,
) => Promise<Map<string, { url: string; name?: string }>>;

type RunOptions = {
  items: PlanItem[];
  /** Parallel fetches. Computed from the tier by the caller — see
   *  `concurrencyForTier`. The engine does not know why it is 3 or 8. */
  concurrency: number;
  resolveArchiveUrls?: ArchiveUrlResolver;
  onProgress?: (progress: DownloadProgress) => void;
  signal: AbortSignal;
};

/** Live counters + the throughput/ETA estimate, shared by every engine. */
function progressTracker(items: PlanItem[], onProgress?: (p: DownloadProgress) => void) {
  const total = items.length;
  const totalBytes = items.reduce((n, i) => n + i.bytes, 0);
  const startedAt = Date.now();
  let done = 0;
  let bytesDone = 0;
  // Bytes actually pulled over the network. Kept apart from `bytesDone` so a
  // resumed run — where most items are skipped instantly — doesn't report a
  // throughput of several GB/s and an ETA of zero.
  let fetchedBytes = 0;
  return {
    advance(bytes: number, fetched = true) {
      done += 1;
      bytesDone += bytes;
      if (fetched) fetchedBytes += bytes;
      const elapsed = (Date.now() - startedAt) / 1000;
      // No estimate until there is something to estimate FROM. An upfront or
      // near-instant guess is worse than no number: a wrong ETA erodes trust
      // more than an absent one, which is also why nothing is shown before the
      // download starts.
      const measurable = elapsed >= 3 && fetchedBytes > 0;
      const throughput = measurable ? fetchedBytes / elapsed : null;
      onProgress?.({
        done,
        total,
        bytesDone,
        totalBytes,
        throughput,
        etaSeconds:
          throughput && totalBytes > bytesDone
            ? Math.round((totalBytes - bytesDone) / throughput)
            : null,
      });
    },
  };
}

/** Resolve archive URLs for the items that need them, and fold the answers back
 *  in. Items the resolver omits keep their web URL and are reported degraded. */
async function withResolvedUrls(
  items: PlanItem[],
  signal: AbortSignal,
  resolve?: ArchiveUrlResolver,
  /** Names an earlier run of this same download settled on. Names are made
   *  unique across the WHOLE selection; worked out again over just the photos
   *  that are left, "DSC_1 (2)" would become "DSC_1" and be taken for the
   *  photo already saved under that name. */
  fixedNames?: SettledNames,
): Promise<PlanItem[]> {
  const pending = items.filter((i) => i.needsArchiveUrl);
  if (!resolve || pending.length === 0) return items;
  const resolved = await resolve(pending, signal);
  // Names are re-derived for the whole list, not patched item by item: an
  // archive object can legitimately have a different name from its delivery
  // copy (the original may be a RAW or HEIC file where the 2560px copy is a
  // JPEG), and changing one name can create a collision with another item's.
  // Rebuilding the whole per-folder namespace is the only way to keep the
  // uniqueness `planDownload` established.
  const taken = new Map<string, Set<string>>();
  return items.map((item) => {
    const hit = item.needsArchiveUrl ? resolved.get(item.mediaId) : undefined;
    let seen = taken.get(item.folderName);
    if (!seen) {
      seen = new Set<string>();
      taken.set(item.folderName, seen);
    }
    const name =
      fixedNames?.get(item.mediaId)?.name ??
      dedupeName(seen, hit?.name ? sanitiseFilename(hit.name, item.mediaId) : item.name);
    // An item the server declined or has no archive object for keeps its web
    // URL — the run-time twin of `planDownload`'s plan-time `degraded`.
    if (item.needsArchiveUrl && !hit) {
      // Its size is the web copy's, not the archive's — an expected size that
      // can never match would save another copy on every repeat run.
      return {
        ...item,
        name,
        needsArchiveUrl: false,
        degraded: true,
        bytes: item.webBytes ?? item.bytes,
        bytesEstimated: item.webBytes === undefined,
      };
    }
    return { ...item, name, url: hit ? hit.url : item.url, needsArchiveUrl: false };
  });
}

/* ── 1. directory — the good path ────────────────────────────────────────── */

/**
 * Open the folder picker. MUST be called inside the click gesture, before any
 * `await` that could expire the user activation — resolve the plan first, then
 * call this on the confirm click.
 *
 * The `id` gives the picker a remembered starting location per origin, which is
 * a real quality-of-life win on repeat downloads.
 *
 * The two ways of getting no handle are reported separately and must stay that
 * way. `cancelled` is the user dismissing the dialog — an `AbortError`, which is
 * an outcome and not a failure, and must never raise an error toast. Everything
 * else means the API is unusable here: the probe can answer `"directory"` and
 * the call still throw inside a cross-origin iframe or a non-secure context, and
 * the caller re-plans against a ZIP method rather than dead-ending.
 */
export async function openDirectoryTarget(): Promise<{
  dir: FsDirHandle | null;
  cancelled?: boolean;
  /** Why the picker could not be used, when it threw. Reported: a browser that
   *  has the picker and still lands on a ZIP is otherwise invisible. */
  error?: unknown;
}> {
  const picker = (window as unknown as { showDirectoryPicker?: DirectoryPicker })
    .showDirectoryPicker;
  if (typeof picker !== "function") return { dir: null };
  try {
    return { dir: await picker({ mode: "readwrite", id: "vyavasth-gallery" }) };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { dir: null, cancelled: true };
    }
    // SecurityError / NotAllowedError / anything else: not a dead end.
    console.warn("[download] directory picker unavailable", err);
    return { dir: null, error: err };
  }
}

/** (Re)acquire read-write permission on a handle persisted from a past run. */
export async function ensureReadwrite(handle: FsDirHandle): Promise<boolean> {
  try {
    if ((await handle.queryPermission?.({ mode: "readwrite" })) === "granted") return true;
    return (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
  } catch {
    return false;
  }
}

/** Files already in a target directory, keyed by name, valued by byte size. */
async function existingFiles(dir: FsDirHandle): Promise<Map<string, number>> {
  const found = new Map<string, number>();
  try {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== "file") continue;
      try {
        found.set(name.toLowerCase(), (await handle.getFile()).size);
      } catch {
        // Unreadable entry — treat as absent and re-fetch.
      }
    }
  } catch {
    // A directory we cannot enumerate simply has no resume information.
  }
  return found;
}

/**
 * Everything already on disk in the folders this plan will write into, as
 * `"folder/name" -> size`. Enumerated BEFORE the first fetch so the modal can
 * tell the guest what will be skipped, and scoped to the folders we actually
 * need rather than walking the user's whole Downloads tree.
 */
export async function scanExisting(
  dir: FsDirHandle,
  items: PlanItem[],
): Promise<Map<string, number>> {
  const byFolder = new Map<string, Map<string, number>>();
  const folders = new Set(items.map((i) => i.folderName));
  for (const folder of folders) {
    if (!folder) {
      byFolder.set("", await existingFiles(dir));
      continue;
    }
    try {
      byFolder.set(folder, await existingFiles(await dir.getDirectoryHandle(folder)));
    } catch {
      byFolder.set(folder, new Map()); // doesn't exist yet — nothing to skip
    }
  }
  const flat = new Map<string, number>();
  for (const [folder, files] of byFolder) {
    for (const [name, size] of files) flat.set(`${folder}/${name}`, size);
  }
  return flat;
}

/** Longest walk through "name (2)", "name (3)"… before giving up on a name. */
const MAX_NAME_TRIES = 500;

/** The names a photo may be saved under, in order: its own, then "name (2)",
 *  "name (3)"… minus any that belong to another photo in this download. The
 *  order is fixed, which is what lets a repeat run find the same copy again. */
function* nameChoices(name: string, planned: ReadonlySet<string>): Generator<string> {
  yield name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; n <= MAX_NAME_TRIES; n++) {
    const choice = `${base} (${n})${ext}`;
    if (!planned.has(choice.toLowerCase())) yield choice;
  }
}

/** Lower-cased names this download uses in each folder. */
function plannedNames(items: { folderName: string; name: string }[]): Map<string, Set<string>> {
  const byFolder = new Map<string, Set<string>>();
  for (const item of items) {
    const names = byFolder.get(item.folderName) ?? new Set<string>();
    names.add(item.name.toLowerCase());
    byFolder.set(item.folderName, names);
  }
  return byFolder;
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** A file of `size` bytes is this photo. An assumed size proves nothing —
 *  better a redundant fetch than a silently missing photo. */
const isSameSize = (item: PlanItem, size: number): boolean =>
  size > 0 && !item.bytesEstimated && size === item.bytes;

/**
 * How many of `items` `scanExisting` says are already saved. A file counts only
 * when the name (or its "name (2)" stand-in, where the guest's own file had the
 * name first) AND the byte size match: size-matching is what makes a truncated
 * file from an interrupted run self-heal instead of being skipped forever.
 */
export function countSkippable(items: PlanItem[], existing: Map<string, number>): number {
  const planned = plannedNames(items);
  return items.reduce((n, item) => (isAlreadySaved(item, existing, planned) ? n + 1 : n), 0);
}

function isAlreadySaved(
  item: PlanItem,
  existing: Map<string, number>,
  planned: Map<string, Set<string>>,
): boolean {
  for (const name of nameChoices(item.name, planned.get(item.folderName) ?? NO_NAMES)) {
    const size = existing.get(`${item.folderName}/${name.toLowerCase()}`);
    if (size === undefined) return false;
    if (isSameSize(item, size)) return true;
  }
  return false;
}

const DIRECTORY_CONCURRENCY = 4;

/** Pause before the end-of-run sweep, and its attempts per photo. */
const SWEEP_PAUSE_MS = 3000;
const SWEEP_ATTEMPTS = 2;

/** Attempts per photo at the network before it is counted as failed (matches
 *  the ZIP path), and at the file: a short lock clears by the second try, and
 *  a bad folder should be found out quickly. */
const DIRECTORY_ATTEMPTS = 4;
const FILE_ATTEMPTS = 2;

/** First pause between tries; doubles each time. */
const RETRY_PAUSE_MS = 500;

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Storage answered 4xx other than 429: asking again gets the same answer. */
const isClientError = (err: StepError): boolean => {
  const status = err.step === "fetch" && /HTTP (\d{3})$/.exec(err.message)?.[1];
  return Boolean(status && status.startsWith("4") && status !== "429");
};

/** Ask storage for a photo and return its byte stream. */
async function openPhoto(url: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  return during("fetch", async () => {
    let res = await fetch(url, { cache: "no-store", signal });
    if (!res.ok || !res.body) {
      // A migrated booking serves its web copies from the cold host, and an
      // archive object lives there too — the same single retry the ZIP path
      // has always made.
      const fallback = coldFallback(url);
      if (fallback !== url) res = await fetch(fallback, { cache: "no-store", signal });
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    return res.body;
  });
}

/**
 * `source.pipeTo(target)`, except that the error says which END broke. `pipeTo`
 * rejects with a bare error either way, so a full disk and a dropped connection
 * look the same. One chunk is in hand at a time, and each write is awaited, so
 * nothing is buffered.
 */
async function pump(
  source: ReadableStream<Uint8Array>,
  target: FsWritable,
  /** How to stop the source once the target has failed. */
  stopSource: (reader: ReadableStreamDefaultReader<Uint8Array>) => void = (reader) =>
    void reader.cancel().catch(() => {}),
): Promise<number> {
  const reader = source.getReader();
  const writer = target.getWriter();
  // Both are awaited below; this only stops a rejection being reported twice.
  writer.closed.catch(() => {});
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await during("read", () => reader.read());
      if (done) break;
      await during("write", () => writer.write(value));
      bytes += value.byteLength;
    }
    if (bytes === 0) throw new StepError("read", new Error("empty response"));
    await during("close", () => writer.close());
    return bytes;
  } catch (err) {
    stopSource(reader);
    await writer.abort(err).catch(() => {});
    throw err;
  }
}

type OpenedFile =
  | { alreadySaved: true }
  | {
      alreadySaved?: false;
      writable: FsWritable;
      /** Undo what opening did, touching nothing that was there before. */
      discard: () => Promise<void>;
      /** The file is complete and no longer ours to delete. */
      keep: () => void;
    };

/**
 * Open the file a photo will be saved into. NEVER one that already holds
 * something this run did not write: such a name is taken, and the photo is
 * saved as "name (2)" instead. An empty file is the leftover of an interrupted
 * run and is reused.
 */
async function openFile({
  into,
  item,
  name,
  planned,
  path,
  ours,
}: {
  into: FsDirHandle;
  item: PlanItem;
  name: string;
  planned: ReadonlySet<string>;
  /** Prefix that makes `ours` unique across folders. */
  path: string;
  /** Files this run created and has not finished. */
  ours: Set<string>;
}): Promise<OpenedFile> {
  return during("open", async () => {
    for (const choice of nameChoices(name, planned)) {
      const key = `${path}/${choice}`;
      if (!ours.has(key)) {
        const found = await into.getFileHandle(choice).catch((err: unknown) => {
          if ((err as { name?: unknown } | null)?.name === "NotFoundError") return null;
          throw err;
        });
        if (found) {
          // Unreadable means unknown, and unknown means not ours to replace.
          const size = await found.getFile().then((f) => f.size, () => -1);
          if (isSameSize(item, size)) return { alreadySaved: true };
          if (size !== 0) continue;
        } else {
          ours.add(key);
        }
      }
      const discard = async () => {
        if (!ours.has(key)) return;
        await into.removeEntry(choice).then(() => ours.delete(key), () => {});
      };
      try {
        const handle = await into.getFileHandle(choice, { create: true });
        return { writable: await handle.createWritable(), discard, keep: () => ours.delete(key) };
      } catch (err) {
        await discard();
        throw err;
      }
    }
    throw new Error("no free file name");
  });
}

/**
 * Write every item straight into the chosen folder, streamed.
 *
 * Never `await res.blob()` here: at archive tier a buffered read would hold
 * ~50 MB per in-flight item for no reason, and streaming is the entire point of
 * this path — peak memory is one file's worth of chunks whatever the selection
 * size.
 *
 * The file is opened BEFORE its photo is fetched, so a folder that cannot take
 * files costs no downloads, and photos go one at a time until the folder has
 * proved itself. What a failure means is decided by `failure-step.ts`.
 *
 * Subdirectories mirror `folderName`. Without that, two photos named
 * DSC_4821.jpg from different folders silently overwrite each other — the
 * upload keys carry a nonce for exactly this reason, and the download has to
 * reintroduce the separation. Where the browser refuses to create a
 * subdirectory (Samsung Internet), those photos go into the top of the chosen
 * folder instead, under a folder-prefixed name (`flattenedName`).
 */
export async function runDirectoryDownload({
  dir,
  items,
  concurrency = DIRECTORY_CONCURRENCY,
  resolveArchiveUrls,
  onProgress,
  signal,
  existing,
  fixedNames,
  onFirstSave,
  onInFolder,
  sweepPauseMs = SWEEP_PAUSE_MS,
  retryPauseMs = RETRY_PAUSE_MS,
}: Omit<RunOptions, "concurrency"> & {
  dir: FsDirHandle;
  concurrency?: number;
  /** From `scanExisting`, so the skip decision matches what the modal promised. */
  existing?: Map<string, number>;
  /** `names` from an earlier run of this same download. */
  fixedNames?: SettledNames;
  /** The folder has taken a photo, so it is worth remembering. */
  onFirstSave?: () => void;
  /** Called for each photo as it is found or saved in the folder, for a page
   *  that closes before this returns. */
  onInFolder?: (mediaId: string) => void;
  /** Pauses. Overridden only by tests. */
  sweepPauseMs?: number;
  retryPauseMs?: number;
}): Promise<EngineResult> {
  const resolved = await withResolvedUrls(items, signal, resolveArchiveUrls, fixedNames);

  const known = existing ?? new Map<string, number>();
  // Names an earlier run used stay reserved, so a photo it saved into this same
  // folder is never mistaken for one of these.
  const planned = plannedNames([...resolved, ...(fixedNames?.values() ?? [])]);
  const progress = progressTracker(resolved, onProgress);
  const health = destinationHealth();
  // Stops every worker at once, for the guest's cancel and for a folder that
  // has failed. Only `signal` means the guest cancelled.
  const halt = new AbortController();
  const onCancel = () => halt.abort();
  if (signal.aborted) halt.abort();
  signal.addEventListener("abort", onCancel);
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        halt.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      halt.signal.addEventListener("abort", done);
      if (halt.signal.aborted) done();
    });

  // Cache of created subdirectory handles — `getDirectoryHandle(create: true)`
  // per photo would be thousands of redundant SAF round-trips on Android. A
  // folder the browser refuses to create resolves to null: its photos go into
  // the top of the chosen folder instead.
  const dirs = new Map<string, Promise<FsDirHandle | null>>();
  const targetDir = (folder: string): Promise<FsDirHandle | null> => {
    if (!folder) return Promise.resolve(dir);
    let handle = dirs.get(folder);
    if (!handle) {
      handle = dir.getDirectoryHandle(folder, { create: true }).catch((err: unknown) => {
        console.warn(`[download] could not create folder "${folder}" — saving its photos flat`, err);
        return null;
      });
      dirs.set(folder, handle);
    }
    return handle;
  };
  // Folder-prefixed names, for photos that have to be saved at the top of the
  // chosen folder. Worked out for the whole list in order, so a repeat run
  // arrives at the same names, and kept clear of the top-level photos' own.
  let flatNames: Map<string, string> | undefined;
  const topLevelNames = new Set(planned.get("") ?? []);
  const flatNameFor = (item: PlanItem): string => {
    flatNames ??= new Map(
      resolved
        .filter((i) => i.folderName)
        .map((i) => [i.mediaId, flattenedName(topLevelNames, i.folderName, i.name)]),
    );
    return flatNames.get(item.mediaId) ?? item.name;
  };

  const savedIds: string[] = [];
  const skippedIds: string[] = [];
  const failedIds: string[] = [];
  const fileFailedIds: string[] = [];
  const settled = new Set<PlanItem>();
  const failureReasons: string[] = [];
  let failedUrl: string | undefined;
  let failedStep: DownloadStep | undefined;
  const ours = new Set<string>();

  /** One complete attempt: open, fetch, stream, close. */
  async function attempt(item: PlanItem, url: string): Promise<"saved" | "skipped"> {
    const sub = await targetDir(item.folderName);
    const file = await openFile({
      into: sub ?? dir,
      item,
      name: sub ? item.name : flatNameFor(item),
      planned: sub ? (planned.get(item.folderName) ?? NO_NAMES) : topLevelNames,
      path: sub ? item.folderName : "",
      ours,
    });
    if (file.alreadySaved) return "skipped";
    try {
      if (halt.signal.aborted) throw ABORTED;
      const body = await openPhoto(url, halt.signal);
      await pump(body, file.writable);
      file.keep();
      return "saved";
    } catch (err) {
      // An unfinished file looks like a photo to the guest. Aborting drops what
      // was written; `discard` then removes the file only if this run made it.
      await file.writable.abort(err).catch(() => {});
      await file.discard();
      throw err;
    }
  }

  /** Save one photo, retrying as its failing step deserves. */
  async function saveOne(
    item: PlanItem,
    { networkAttempts = DIRECTORY_ATTEMPTS, sweep = false } = {},
  ): Promise<"saved" | "skipped" | "halted" | StepError> {
    if (isAlreadySaved(item, known, planned)) return "skipped";
    // The shown URL first, then the cache-keyed one (see `cacheKeyed` for why
    // that is the attempt that tends to get through).
    const alternate = keyedForThisPage(item.url);
    let networkTries = 0;
    let fileTries = 0;
    let firstNetworkError: StepError | undefined;
    for (;;) {
      if (halt.signal.aborted) return "halted";
      try {
        return await attempt(item, networkTries === 0 && !sweep ? item.url : alternate);
      } catch (thrown) {
        if (halt.signal.aborted) return "halted";
        const err = thrown instanceof StepError ? thrown : new StepError("open", thrown);
        if (isFileStep(err.step)) {
          if (health.isFatal(err)) {
            halt.abort();
            return err;
          }
          if (++fileTries >= FILE_ATTEMPTS) return err;
        } else {
          firstNetworkError ??= err; // the first error is the one worth reporting
          if (isClientError(err) || ++networkTries >= networkAttempts) return firstNetworkError;
        }
        await pause(retryPauseMs * 2 ** (networkTries + fileTries - 1));
        if (!halt.signal.aborted) await whenVisible();
      }
    }
  }

  // Photos that ran out of attempts in the main pass. They get one more go at
  // the end, alone and after a pause — see the sweep below.
  const retryLater: PlanItem[] = [];
  let lastFileError: StepError | undefined;

  /** Save one photo and count it. */
  async function take(item: PlanItem, sweep = false): Promise<"saved" | "skipped" | "halted" | "network" | "file"> {
    const outcome = await saveOne(item, sweep ? { networkAttempts: SWEEP_ATTEMPTS, sweep } : {});
    if (outcome === "halted") return outcome;
    if (outcome === "saved" || outcome === "skipped") {
      settled.add(item);
      progress.advance(item.bytes, outcome === "saved");
      if (outcome === "skipped" || outcome === "saved") onInFolder?.(item.mediaId);
      if (outcome === "skipped") skippedIds.push(item.mediaId);
      else {
        if (savedIds.push(item.mediaId) === 1) onFirstSave?.();
        health.saved();
      }
      return outcome;
    }
    const isFile = isFileStep(outcome.step);
    if (isFile) {
      lastFileError = outcome;
      if (!sweep) health.strike(item.mediaId, outcome);
      if (health.stopped) halt.abort();
    }
    // A missing or forbidden photo (4xx) will not improve by the end of the
    // run: count it now rather than make the sweep ask again.
    if (sweep || health.stopped || isClientError(outcome)) {
      failedIds.push(item.mediaId);
      failedStep ??= outcome.step;
      if (isFile) fileFailedIds.push(item.mediaId);
      // Only ever a photo that could not be FETCHED: the reporter probes it.
      else failedUrl ??= item.url;
      noteFailureReason(failureReasons, `${outcome.step}: ${outcome.message}`);
      progress.advance(0, false);
    } else {
      retryLater.push(item);
    }
    return isFile ? "file" : "network";
  }

  let next = 0;
  try {
    // The folder check: real photos, one at a time, until one is saved. A photo
    // whose file opened but whose download failed ends it too — the network is
    // slow or down, and going one by one would only make that worse.
    while (next < resolved.length && !halt.signal.aborted) {
      const outcome = await take(resolved[next++]);
      if (outcome === "saved" || outcome === "network") break;
    }
    // Fixed-size worker pool. Higher than 4 does not help a single link and
    // multiplies Storage Access Framework pressure on Android.
    const worker = async () => {
      while (next < resolved.length && !halt.signal.aborted) await take(resolved[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, resolved.length) }, () => worker()));
    // The sweep. A photo that failed four times inside a busy pool usually
    // failed for a reason that has passed by the end of the run — a hidden tab
    // whose requests Chrome paused, a phone that dropped to 3G for a minute, a
    // Windows file briefly locked by a virus scan or OneDrive ("InvalidStateError
    // … state had changed since it was read from disk"). The reports show runs
    // of 600–2,000 photos losing 1–4 this way. One more go each, one at a time,
    // once the tab is visible again and the network has had a few seconds.
    if (retryLater.length > 0 && !halt.signal.aborted) {
      await whenVisible();
      await pause(sweepPauseMs);
      for (const item of retryLater) {
        if (halt.signal.aborted) break;
        await take(item, true);
      }
    }
  } finally {
    signal.removeEventListener("abort", onCancel);
  }

  // Too few photos to reach the strike limit, but not one could be written.
  const tried = failedIds.length;
  if (lastFileError && !signal.aborted && tried === resolved.length && fileFailedIds.length === tried) {
    health.nothingWorked(lastFileError);
  }
  return {
    saved: savedIds.length,
    skipped: skippedIds.length,
    failed: failedIds.length,
    ...(signal.aborted ? { aborted: true } : health.stopped ? { stopped: health.stopped } : {}),
    folderName: dir.name,
    failureReasons,
    failedUrl,
    failedStep,
    savedIds,
    skippedIds,
    failedIds,
    fileFailedIds,
    unsavedIds: resolved.filter((item) => !settled.has(item)).map((item) => item.mediaId),
    names: new Map([...(fixedNames ?? []), ...resolved.map(({ mediaId, folderName, name }) => [mediaId, { folderName, name }] as const)]),
  };
}


/* ── 2. streamZip / memoryZip ────────────────────────────────────────────── */

/** What came of asking where to put a ZIP. There is deliberately no "no target,
 *  carry on" answer: a caller that has no file must re-plan (`planZipFallback`),
 *  because building the same ZIP in memory instead ignores the memory cap. */
export type ZipTarget =
  | { target: FsWritable }
  | { cancelled: true }
  /** The picker is missing, refused, or its file could not be opened. */
  | { error: StepError };

/**
 * Open a "Save as" target for a ZIP. Same gesture discipline as
 * `openDirectoryTarget`.
 */
export async function openZipTarget(name: string): Promise<ZipTarget> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (typeof picker !== "function") return { error: new StepError("open", new Error("no save picker")) };
  let handle: Awaited<ReturnType<SaveFilePicker>>;
  try {
    handle = await picker({
      suggestedName: name,
      types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
    });
  } catch (err) {
    // Only the picker itself can be dismissed. The same error from
    // `createWritable` below is a failure.
    if (err instanceof DOMException && err.name === "AbortError") return { cancelled: true };
    console.warn("[download] save picker unavailable", err);
    return { error: new StepError("open", err) };
  }
  try {
    return { target: await handle.createWritable() };
  } catch (err) {
    console.warn("[download] ZIP file could not be opened", err);
    return { error: new StepError("open", err) };
  }
}

/** Full path of a ZIP entry: folders are mirrored inside the archive too, and
 *  names are made unique within each folder as they are added. */
function zipPaths(items: PlanItem[]): string[] {
  const taken = new Map<string, Set<string>>();
  return items.map((item) => {
    let seen = taken.get(item.folderName);
    if (!seen) {
      seen = new Set<string>();
      taken.set(item.folderName, seen);
    }
    const name = dedupeName(seen, item.name);
    return item.folderName ? `${item.folderName}/${name}` : name;
  });
}

/**
 * Build one ZIP. `target` non-null streams it to disk (bounded memory, any
 * size); null buffers it into a Blob and triggers a normal download.
 *
 * Each image is fetched fully into a Blob BEFORE it enters the archive — that
 * is what makes it an atomic, retryable unit, so a network hiccup retries one
 * photo instead of aborting the whole file, which is what happens when
 * `client-zip` is fed a live network stream that dies mid-read.
 */
export async function runZipDownload({
  target,
  zipName,
  items,
  concurrency,
  resolveArchiveUrls,
  onProgress,
  signal,
}: RunOptions & { target: FsWritable | null; zipName: string }): Promise<EngineResult> {
  const resolved = await withResolvedUrls(items, signal, resolveArchiveUrls);
  if (signal.aborted) {
    if (target) await target.abort(ABORTED).catch(() => {});
    return { saved: 0, skipped: 0, failed: 0, aborted: true, unsavedIds: resolved.map((i) => i.mediaId) };
  }
  if (resolved.length === 0) {
    if (target) await target.close().catch(() => {});
    return { saved: 0, skipped: 0, failed: 0 };
  }

  const paths = zipPaths(resolved);
  const progress = progressTracker(resolved, onProgress);

  let saved = 0;
  let failed = 0;
  const failureReasons: string[] = [];
  const savedIds: string[] = [];
  const failedIds: string[] = [];
  let failedUrl: string | undefined;
  const fetches = new AbortController();
  if (signal.aborted) fetches.abort();
  signal.addEventListener("abort", () => fetches.abort(), { once: true });
  async function* members(): AsyncGenerator<{ name: string; input: Uint8Array }> {
    // Sliding window of in-flight downloads — each resolves to a fully-buffered
    // Blob (or null), so what `client-zip` is handed is always complete.
    const pending: { name: string; mediaId: string; bytes: number; blob: Promise<Blob | null> }[] = [];
    let next = 0;
    const fill = () => {
      while (pending.length < concurrency && next < resolved.length) {
        const item = resolved[next];
        pending.push({
          name: paths[next],
          mediaId: item.mediaId,
          bytes: item.bytes,
          blob: fetchImageBlob(item.url, fetches.signal, (reason) => {
            failedUrl ??= item.url;
            noteFailureReason(failureReasons, reason);
          }),
        });
        next++;
      }
    };
    fill();
    while (pending.length) {
      // Checked before each member, so a cancel lands within one photo rather
      // than at the end of the archive.
      if (signal.aborted) throw ABORTED;
      const entry = pending.shift()!;
      fill();
      const blob = await entry.blob;
      if (signal.aborted) throw ABORTED;
      // Read the photo into memory HERE, where a failure is that one photo's.
      // Handed over as a Blob, `client-zip` reads it later inside the ZIP stream,
      // where an unreadable Blob (browsers page large ones to disk, and can lose
      // them) surfaces as a bare "TypeError: Failed to fetch" that ends the whole
      // run — the "Failed at: run" reports on memoryZip.
      let bytes: Uint8Array | null = null;
      if (blob) {
        try {
          bytes = new Uint8Array(await blob.arrayBuffer());
        } catch (err) {
          failedUrl ??= resolved[paths.indexOf(entry.name)]?.url;
          noteFailureReason(failureReasons, `unreadable after download: ${describeError(err)}`);
        }
      }
      progress.advance(bytes?.byteLength ?? 0);
      if (bytes) {
        saved += 1;
        savedIds.push(entry.mediaId);
        yield { name: entry.name, input: bytes };
      } else {
        failed += 1;
        failedIds.push(entry.mediaId);
      }
    }
  }

  const zipStream = makeZip(members());
  // A ZIP is all or nothing: until it is finished, the guest has no photos,
  // however many were fetched.
  const nothing = {
    saved: 0,
    skipped: 0,
    savedIds: [],
    unsavedIds: resolved.map((item) => item.mediaId),
    failureReasons,
    failedUrl,
  };
  try {
    if (target) {
      // True streaming to disk. When the disk fails, stop the photo fetches
      // rather than cancel the stream: `client-zip` answers a cancel with a
      // rejection nobody can catch.
      await pump(zipStream, target, () => fetches.abort());
    } else {
      const blob = await streamToBlob(zipStream); // buffer, then download
      triggerBlobDownload(blob, zipName);
    }
  } catch (err) {
    if (signal.aborted) return { ...nothing, failed, aborted: true, failedIds };
    // The photos were fine and the file was not: say so, so the caller can
    // re-plan instead of offering the same thing again.
    if (err instanceof StepError && isFileStep(err.step)) {
      return {
        ...nothing,
        failed: resolved.length,
        failedIds: nothing.unsavedIds,
        failedUrl: undefined,
        failedStep: err.step,
        failureReasons: [`${err.step}: ${err.message}`],
        stopped: {
          kind: isDiskFull(err.cause) ? "diskFull" : "unusable",
          permissionRefused: isPermissionRefusal(err.cause),
          step: err.step,
          error: err.message,
        },
      };
    }
    // Say where it broke: the ZIP stream's own errors are otherwise
    // indistinguishable from a fetch error in the failure report.
    const cause = err instanceof StepError ? err.cause : err;
    if (cause instanceof Error) {
      cause.message += ` (while building the ZIP: ${saved} of ${resolved.length} photos fetched)`;
    }
    throw cause;
  }
  return { saved, skipped: 0, failed, failureReasons, failedUrl, savedIds, failedIds, unsavedIds: failedIds };
}

/* ── 3. batchedZip ───────────────────────────────────────────────────────── */

/**
 * One part of a batched download. Runs `memoryZip` over that part alone.
 *
 * Every part is user-initiated from the modal and never triggered automatically
 * in sequence: browsers block repeated automatic downloads, and a guest who did
 * not click loses track of what actually saved.
 */
export function runBatchPart(
  options: Omit<RunOptions, "items"> & { items: PlanItem[]; zipName: string },
): Promise<EngineResult> {
  return runZipDownload({ ...options, target: null });
}

/** `"{event} - part {i} of {n}.zip"`. */
export function batchPartName(base: string, index: number, count: number): string {
  return `${base} - part ${index + 1} of ${count}.zip`;
}

/* ── 4. share ────────────────────────────────────────────────────────────── */

/**
 * Fetch one set of photos as files, ready to hand to the share sheet.
 *
 * This engine stops short of saving anything: the share sheet needs a tap, so
 * the caller holds the files and opens it from a button. `saved` here therefore
 * counts photos FETCHED; whether they were kept is the share's outcome.
 *
 * Folders are not mirrored — Photos has no folders to mirror them into — so
 * names are made unique across the whole set instead.
 */
export async function fetchShareSet({
  items,
  concurrency,
  resolveArchiveUrls,
  onProgress,
  signal,
}: RunOptions): Promise<EngineResult & { files: File[] }> {
  const resolved = await withResolvedUrls(items, signal, resolveArchiveUrls);
  if (signal.aborted) return { saved: 0, skipped: 0, failed: 0, aborted: true, files: [] };

  const progress = progressTracker(resolved, onProgress);
  const taken = new Set<string>();
  const names = resolved.map((item) => dedupeName(taken, item.name));
  const failureReasons: string[] = [];
  const slots: (File | null)[] = resolved.map(() => null);
  const failedIds: string[] = [];
  let failed = 0;
  let failedUrl: string | undefined;

  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next++;
      if (index >= resolved.length || signal.aborted) return;
      const blob = await fetchImageBlob(resolved[index].url, signal, (reason) => {
        failedUrl ??= resolved[index].url;
        noteFailureReason(failureReasons, reason);
      });
      if (signal.aborted) return;
      progress.advance(blob?.size ?? 0);
      if (blob) slots[index] = toShareFile(blob, names[index]);
      else {
        failed += 1;
        failedIds.push(resolved[index].mediaId);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, resolved.length) }, () => worker()));

  // Order preserved, so the set lands in Photos in gallery order.
  const files = slots.filter((file): file is File => file !== null);
  if (signal.aborted) {
    return { saved: 0, skipped: 0, failed, aborted: true, failureReasons, files: [] };
  }
  return { saved: files.length, skipped: 0, failed, failureReasons, failedUrl, failedIds, unsavedIds: failedIds, files };
}

/* ── 5. native — the browser's own download manager ──────────────────────── */

/** Gap between hand-offs. Browsers collapse or block a burst of downloads;
 *  spaced out, Chrome asks once ("download multiple files?") and then lets
 *  them through. */
export const NATIVE_GAP_MS = 700;

/**
 * Hand each photo to the browser's own download manager, one after another.
 * No `fetch`, no CORS, nothing read into the page.
 *
 * This is the rescue for a browser that cannot build a ZIP or write a folder
 * because it will not let the page READ a photo at all — OPPO's HeyTap and
 * older Opera refuse every photo that way, and a ZIP needs every byte in the
 * page. The download manager fetches the photo itself, survives a weak network
 * and puts the file where the phone keeps downloads. The page cannot see
 * whether each one finished, so the result counts photos handed off, never
 * photos saved.
 *
 * `trigger` is injected so this runs under `node --test` without a DOM; the
 * caller passes `triggerNativeDownload`. Must be started from a tap: the first
 * hand-off rides it, and the browser's multiple-downloads prompt covers the rest.
 */
export async function runNativeDownloads({
  items,
  resolveArchiveUrls,
  onProgress,
  signal,
  trigger,
  gapMs = NATIVE_GAP_MS,
}: Omit<RunOptions, "concurrency"> & {
  trigger: (url: string) => void;
  gapMs?: number;
}): Promise<EngineResult> {
  const resolved = await withResolvedUrls(items, signal, resolveArchiveUrls);
  const progress = progressTracker(resolved, onProgress);
  let handedOff = 0;
  const stopped = (): EngineResult => ({
    saved: 0,
    skipped: 0,
    failed: 0,
    handedOff,
    aborted: true,
    unsavedIds: resolved.slice(handedOff).map((item) => item.mediaId),
  });
  for (let i = 0; i < resolved.length; i++) {
    if (signal.aborted) return stopped();
    if (i > 0) {
      await delay(gapMs);
      // A download started from a hidden tab is the one browsers drop.
      await whenVisible();
      if (signal.aborted) return stopped();
    }
    trigger(resolved[i].url);
    handedOff += 1;
    progress.advance(resolved[i].bytes);
  }
  return { saved: 0, skipped: 0, failed: 0, handedOff, unsavedIds: [] };
}

/* ── 6. Shared: wake lock ────────────────────────────────────────────────── */

type WakeLockSentinel = { released: boolean; release(): Promise<void> };

/**
 * Hold a screen wake lock for the duration of a bulk download, re-acquiring it
 * when the tab comes back to the foreground (the browser drops it on hide).
 * Same pattern as the upload side. Returns a release function; failure to
 * acquire is never surfaced — a download that works without a wake lock is
 * still a download that works.
 */
export function holdWakeLock(): () => void {
  if (typeof navigator === "undefined") return () => {};
  const api = (
    navigator as Navigator & {
      wakeLock?: { request(type: "screen"): Promise<WakeLockSentinel> };
    }
  ).wakeLock;
  if (!api) return () => {};

  let sentinel: WakeLockSentinel | null = null;
  let released = false;
  const acquire = () => {
    if (released || document.visibilityState !== "visible") return;
    api
      .request("screen")
      .then((s) => {
        if (released) void s.release().catch(() => {});
        else sentinel = s;
      })
      .catch(() => {});
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible" && (!sentinel || sentinel.released)) acquire();
  };
  acquire();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    released = true;
    document.removeEventListener("visibilitychange", onVisibility);
    void sentinel?.release().catch(() => {});
    sentinel = null;
  };
}
