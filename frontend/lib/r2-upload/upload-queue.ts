/**
 * Web upload queue: the batches a studio adds while another upload is running.
 *
 * A studio shooting on several cameras sorts one card, starts it, and sorts the
 * next card while the first uploads. Each "Upload" press is a BATCH. Batches run
 * strictly one after another on the event's single engine (registry.ts), never
 * in parallel, so a queued batch costs the running one nothing: compression,
 * the adaptive upload concurrency and the create-media flushing are exactly
 * what a lone run gets.
 *
 * Holding a batch is cheap. A `File` is a lazy handle onto bytes on disk, not
 * a buffer, so thousands of queued photos are a list of references until their
 * batch starts and the compressor reads them one by one.
 *
 * The queue lives in memory only. The running batch resumes after a reload from
 * its IndexedDB records, as it always has, but a queued batch cannot: a browser
 * gives back no `File` it handed out before the reload. The page warns before
 * it is closed while anything is queued.
 *
 * This file is pure (no DOM or API imports) so it can be unit tested; the
 * engine owns the queue itself and the network work of starting a batch.
 */

import type { UploadVariant } from "./compressor";
import type { UploadInput } from "./types";

/** One press of Upload in the upload dialog, as the dialog hands it over. */
export type UploadBatchPlan = (
  | { mode: "grouped"; groups: Array<{ name: string; files: File[] }> }
  | { mode: "single"; files: File[]; targetFolderId: string; targetFolderName: string }
) & {
  /** The batch's quality tier. Fixed for the batch. */
  variant: UploadVariant;
  /** Stamp the studio's watermark on this batch. Fixed for the batch. */
  watermark: boolean;
  /** The preset to stamp; null = the default. Fixed for the batch. */
  watermarkPresetId: string | null;
  /**
   * Folders the page knew when the batch was added (name → id), so the batch
   * reuses them instead of creating a duplicate. Grouped mode only.
   */
  existingFolders?: Array<{ name: string; id: string }>;
  /** Upload units the dialog priced this batch at (pay per event events). */
  capUnits?: number | null;
  /** Compressed size the dialog estimated for this batch, in GB (storage plans). */
  estimateGB?: number | null;
};

/** What the UI shows about a batch. Carries no `File`. */
export type UploadBatchSummary = {
  id: string;
  /** "Camera B", or "Camera B + 2 more" for several folders. */
  label: string;
  folderNames: string[];
  photoCount: number;
  variant: UploadVariant;
  watermark: boolean;
  capUnits: number | null;
  estimateGB: number | null;
  addedAt: number;
};

export type UploadQueueState = {
  /** The batch the engine is on now; null when no batch is running. */
  current: UploadBatchSummary | null;
  /** Batches waiting, in the order they will run. */
  pending: UploadBatchSummary[];
  /**
   * Photos finished by the earlier batches of this chain. The engine's own
   * counters start again at every batch, so "N photos uploaded" at the end of
   * a chain is this plus the last batch's count.
   */
  donePhotosBefore: number;
  /** Batches finished in this chain (cancelled ones included). */
  finishedBatches: number;
  /** A stop is settling (photos in flight finishing) — no batch starts until it is done. */
  cancelling: boolean;
  /**
   * The next batch could not start (its folders could not be created). It is
   * kept at the front of `pending`; nothing runs until the studio retries or
   * removes it. Null otherwise.
   */
  startError: string | null;
};

export const EMPTY_QUEUE: UploadQueueState = Object.freeze({
  current: null,
  pending: [],
  donePhotosBefore: 0,
  finishedBatches: 0,
  cancelling: false,
  startError: null,
}) as UploadQueueState;

/* ── file filtering (engine boundary) ───────────────────────────── */

// Camera RAW formats can't be displayed in the browser and are huge — blocked
// at the engine boundary too (the dialog also filters, and is the one that
// tells the studio; this is defence in depth for any caller that bypasses it).
const RAW_EXTENSIONS =
  /\.(raw|cr2|cr3|nef|nrw|arw|srf|sr2|orf|rw2|dng|raf|3fr|kdc|mef|mrw|pef|ptx|r3d|rwl|srw|x3f|erf|fff|iiq)$/i;

/** macOS AppleDouble sidecars (`._foo.jpg`) and other dotfiles carry an image
 *  extension but no decodable pixels. */
function isJunkFile(name: string): boolean {
  const base = name.split("/").pop() ?? name;
  return base.startsWith("._") || base === ".DS_Store" || base.startsWith(".");
}

type NamedFile = { name: string; type: string; size: number };

/** Keep only uploadable images; logs a summary of anything dropped. */
export function filterUploadableImages<T extends NamedFile>(files: T[]): T[] {
  const kept = files.filter((f) => {
    const sizeMB = (f.size / 1024 / 1024).toFixed(2);
    if (isJunkFile(f.name)) {
      console.warn("[upload:filter] skipping macOS sidecar/dotfile", { name: f.name, type: f.type || "(no type)", sizeMB });
      return false;
    }
    if (RAW_EXTENSIONS.test(f.name)) {
      console.warn("[upload:filter] skipping RAW file", { name: f.name, type: f.type, sizeMB });
      return false;
    }
    const keep = f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|gif|webp)$/i.test(f.name);
    if (!keep) console.warn("[upload:filter] skipping non-image file", { name: f.name, type: f.type || "(no type)", sizeMB });
    return keep;
  });
  const skipped = files.length - kept.length;
  if (skipped > 0) console.warn(`[upload:filter] ${skipped} of ${files.length} file(s) skipped at the engine boundary`);
  return kept;
}

/**
 * Group a folder pick by its first subfolder (legacy callers that hand over
 * bare files rather than resolved groups).
 */
export function groupByFirstSubfolder<T extends { webkitRelativePath?: string }>(
  files: T[],
): Array<{ name: string; files: T[] }> {
  const map = new Map<string, T[]>();
  for (const f of files) {
    const parts = (f.webkitRelativePath ?? "").split("/").filter(Boolean);
    // parts[0] = the picked folder; parts[1] (if present) = a subfolder.
    const sub = parts.length >= 3 ? parts[1] : parts.length >= 2 ? parts[0] : "Uncategorised";
    const bucket = map.get(sub) ?? [];
    bucket.push(f);
    map.set(sub, bucket);
  }
  return Array.from(map.entries()).map(([name, list]) => ({ name, files: list }));
}

/* ── plans and summaries ────────────────────────────────────────── */

/**
 * Filter a plan's files down to uploadable images and drop empty groups.
 * Null when nothing is left to upload. Done once, when the batch is added, so
 * the count the queue shows is the count that will upload.
 */
export function normalizeBatchPlan(plan: UploadBatchPlan): UploadBatchPlan | null {
  if (plan.mode === "single") {
    const files = filterUploadableImages(plan.files);
    return files.length > 0 ? { ...plan, files } : null;
  }
  const groups = plan.groups
    .map((g) => ({ name: g.name, files: filterUploadableImages(g.files) }))
    .filter((g) => g.files.length > 0);
  return groups.length > 0 ? { ...plan, groups } : null;
}

/** Folder names a plan uploads into, in order, without repeats. */
export function batchFolderNames(plan: UploadBatchPlan): string[] {
  if (plan.mode === "single") return [plan.targetFolderName || "Folder"];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of plan.groups) {
    if (!seen.has(g.name)) {
      seen.add(g.name);
      out.push(g.name);
    }
  }
  return out;
}

export function batchPhotoCount(plan: UploadBatchPlan): number {
  return plan.mode === "single" ? plan.files.length : plan.groups.reduce((n, g) => n + g.files.length, 0);
}

/** The tier as the queue names it: short, so it fits a row on a phone. */
export function batchTierLabel(variant: UploadVariant): string {
  return variant === "4096" ? "4K" : variant === "original" ? "Original" : "HD";
}

/** "Camera B" · "Camera B + 1 more". */
export function batchLabel(folderNames: string[]): string {
  if (folderNames.length === 0) return "Photos";
  if (folderNames.length === 1) return folderNames[0];
  return `${folderNames[0]} + ${folderNames.length - 1} more`;
}

export function summarizeBatch(plan: UploadBatchPlan, id: string, addedAt: number): UploadBatchSummary {
  const folderNames = batchFolderNames(plan);
  return {
    id,
    label: batchLabel(folderNames),
    folderNames,
    photoCount: batchPhotoCount(plan),
    variant: plan.variant,
    watermark: plan.watermark,
    capUnits: typeof plan.capUnits === "number" ? plan.capUnits : null,
    estimateGB: typeof plan.estimateGB === "number" ? plan.estimateGB : null,
    addedAt,
  };
}

/**
 * The engine inputs for a batch once its folder ids are known. `folderIdByName`
 * is what `ensureFolders` returned (grouped mode only); a group whose folder
 * could not be resolved is left out rather than sent to a made-up folder.
 */
export function batchInputs(plan: UploadBatchPlan, folderIdByName: Map<string, string>): UploadInput[] {
  if (plan.mode === "single") {
    return plan.files.map((file) => ({
      file,
      customFolderId: plan.targetFolderId,
      folderName: plan.targetFolderName || "Folder",
    }));
  }
  const inputs: UploadInput[] = [];
  for (const g of plan.groups) {
    const id = folderIdByName.get(g.name);
    if (!id) continue;
    for (const file of g.files) inputs.push({ file, customFolderId: id, folderName: g.name });
  }
  return inputs;
}

/* ── what the queue holds against the event's limits ────────────── */

/**
 * Capacity already spoken for by uploads that have not landed yet, so a batch
 * added now is checked against what will be left, not what is left this
 * second. The server is still the control (it refuses at presign and at
 * create-media); this only stops the dialog from waving through a batch that
 * is certain to pause on the limit halfway.
 *
 * `currentRemaining` is the running batch's photos not yet in the gallery;
 * its share of units / GB is pro-rated from what the dialog priced it at.
 */
export function queueReservation(
  queue: UploadQueueState,
  currentRemaining: number,
  unitsForPhotos: (count: number, variant: UploadVariant) => number,
): { photos: number; units: number; gb: number } {
  let photos = 0;
  let units = 0;
  let gb = 0;
  const cur = queue.current;
  if (cur && currentRemaining > 0) {
    const remaining = currentRemaining;
    photos += remaining;
    units += unitsForPhotos(remaining, cur.variant);
    if (cur.estimateGB !== null && cur.photoCount > 0) {
      gb += cur.estimateGB * Math.min(1, remaining / cur.photoCount);
    }
  }
  for (const b of queue.pending) {
    photos += b.photoCount;
    units += b.capUnits ?? unitsForPhotos(b.photoCount, b.variant);
    gb += b.estimateGB ?? 0;
  }
  return { photos, units, gb };
}
