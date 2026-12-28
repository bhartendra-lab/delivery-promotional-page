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
  /** Photos that did not reach storage. */
  notSent: number;
  /** Where most of `notSent` stopped, as a fixed word for analytics. */
  notSentStep?: string;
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
  const steps = new Map<string, number>();
  for (const r of records) {
    if (r.status === "uploaded") {
      if (saveFailed) out.notSaved++;
    } else if (r.status !== "saved" && r.updatedAt >= since) {
      // The run is over, so a photo still waiting its turn was not sent either.
      const step = r.status === "failed" ? failedStep(r.lastError) : "not_reached";
      if (step !== "prepare") {
        out.notSent++;
        steps.set(step, (steps.get(step) ?? 0) + 1);
      }
      else if (/\.hei[cf]$/i.test(r.filename)) out.heic++;
      else out.unreadable++;
    }
  }
  if (steps.size > 0) out.notSentStep = [...steps].sort((a, b) => b[1] - a[1])[0][0];
  return out.heic + out.unreadable + out.notSent + out.notSaved > 0 ? out : null;
}

/** The step a photo failed at, from the prefix the engine puts on its error. */
function failedStep(lastError: string | undefined): "prepare" | "sign" | "archive" | "send" {
  if (lastError?.startsWith("compression:")) return "prepare";
  if (lastError?.startsWith("presign:")) return "sign";
  if (lastError?.startsWith("archive:")) return "archive";
  return "send";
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
 * `browser` is its name and version ("Safari 18.1").
 */
export function uploadFailureEvents(f: UploadFailure, saved: number, browser: string) {
  const scope = saved > 0 ? "some_saved" : "none_saved";
  const causes = [
    ["heic", "prepare", f.heic],
    ["unreadable", "prepare", f.unreadable],
    ["not_sent", f.notSentStep ?? "send", f.notSent],
    ["not_saved", "save", f.notSaved],
  ] as const;
  return causes
    .filter(([, , count]) => count > 0)
    .map(([type, step, count]) => ({ type, step, scope, photo_count_bucket: photoCountBucket(count), browser }));
}

/**
 * What analytics gets when browser storage failed during an upload. The studio
 * is not told: the photos go up regardless, only resuming after a reload is
 * affected. `type` is the error's name, never its message.
 */
export function uploadLogEvent(log: { reason: string; recovered: boolean }, browser: string) {
  return { type: log.reason, scope: log.recovered ? "recovered" : "lost", browser };
}
