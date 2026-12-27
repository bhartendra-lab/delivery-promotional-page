import { photoCountBucket } from "./analytics-params.ts";

/**
 * What to tell the studio when photos from an upload didn't make it.
 *
 * The engine keeps a failed photo's record and tries it again when the same
 * file is chosen again, but nothing on screen said a photo had failed: a run
 * where every photo failed simply ended, back on the empty event.
 */

/** The parts of an upload record this needs (lib/r2-upload/types UploadRecord). */
type RunRecord = { status: string; filename: string; lastError?: string; updatedAt: number };

export type UploadFailure = {
  /** HEIC photos this browser could not open. */
  heic: number;
  /** Other photos the browser could not open. */
  unreadable: number;
  /** Photos that were ready but did not reach storage. */
  notSent: number;
  /** Photos that reached storage but are not in the gallery yet. */
  notSaved: number;
};

/**
 * What went wrong in the run that started at `since`, or null when nothing did.
 * Older failures stay on record until the same file is chosen again, so they
 * are left out here. `saveFailed`: the last save to the gallery was refused.
 */
export function uploadFailureOf(records: readonly RunRecord[], since: number, saveFailed: boolean): UploadFailure | null {
  const out: UploadFailure = { heic: 0, unreadable: 0, notSent: 0, notSaved: 0 };
  for (const r of records) {
    if (r.status === "uploaded") {
      if (saveFailed) out.notSaved++;
    } else if (r.status === "failed" && r.updatedAt >= since) {
      // The engine marks a photo it could not open or resize with this prefix.
      if (!r.lastError?.startsWith("compression:")) out.notSent++;
      else if (/\.hei[cf]$/i.test(r.filename)) out.heic++;
      else out.unreadable++;
    }
  }
  return out.heic + out.unreadable + out.notSent + out.notSaved > 0 ? out : null;
}

/** Photos the run that started at `since` put in the gallery. */
export function savedSince(records: readonly RunRecord[], since: number): number {
  return records.filter((r) => r.status === "saved" && r.updatedAt >= since).length;
}

const photos = (n: number, kind = "") => `${n.toLocaleString("en-IN")} ${kind}photo${n === 1 ? "" : "s"}`;

/** Photos to choose again (those waiting to be saved are not among them). */
export const failedPhotoCount = (f: UploadFailure) => f.heic + f.unreadable + f.notSent;

export function uploadFailureTitle(f: UploadFailure): string {
  const failed = failedPhotoCount(f);
  if (failed === 0) return `${photos(f.notSaved)} not in the gallery yet`;
  return `${photos(failed)} didn't upload`;
}

/** One line per cause, each with what to do next. */
export function uploadFailureLines(f: UploadFailure): string[] {
  const lines: string[] = [];
  if (f.notSent > 0) {
    lines.push(`${photos(f.notSent)} couldn't be sent. Check your internet connection, then choose the same photos again.`);
  }
  if (f.heic > 0) {
    lines.push(`${photos(f.heic, "HEIC ")} couldn't be opened in this browser. Save as JPG and choose again, or upload from Safari on an iPhone or Mac.`);
  }
  if (f.unreadable > 0) {
    lines.push(`${photos(f.unreadable)} couldn't be opened. Check that ${f.unreadable === 1 ? "it opens" : "they open"} on this device, then choose again.`);
  }
  if (f.notSaved > 0) {
    lines.push(`${photos(f.notSaved)} uploaded but couldn't be added to the gallery. Press Try again; nothing needs to be uploaded twice.`);
  }
  return lines;
}

/**
 * What analytics gets about a failed run: one entry per cause, so causes can be
 * counted apart. Fixed words only, never a file name or the raw error.
 */
export function uploadFailureEvents(f: UploadFailure, saved: number) {
  const scope = saved > 0 ? "some_saved" : "none_saved";
  const causes = [
    ["heic", f.heic],
    ["unreadable", f.unreadable],
    ["not_sent", f.notSent],
    ["not_saved", f.notSaved],
  ] as const;
  return causes.filter(([, count]) => count > 0).map(([type, count]) => ({ type, scope, photo_count_bucket: photoCountBucket(count) }));
}
