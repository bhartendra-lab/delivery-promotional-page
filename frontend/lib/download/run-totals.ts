/**
 * Adds up a download that is really several engine runs: the parts of a split
 * ZIP, the sets of a share, or a second method finishing what a first could not.
 *
 * Kept by photo id, not only by count. The parts used to be added up as numbers
 * while the ids came from whichever part ran last, so a split ZIP that lost two
 * photos in part 1 and none in part 2 was recorded as "failed, photos unknown",
 * which the server reads as every photo.
 *
 * PURE. No aliased imports: tested under `node --test`.
 */

import { noteFailureReason } from "./failure.ts";

/** The parts of an `EngineResult` this needs. */
export type RunPart = {
  saved: number;
  skipped: number;
  failedIds?: string[];
  /** Everything not saved, tried or not. Defaults to `failedIds`. */
  unsavedIds?: string[];
  failureReasons?: string[];
  failedUrl?: string;
  folderName?: string;
};

export type RunSummary = {
  saved: number;
  skipped: number;
  failed: number;
  failedIds: string[];
  unsavedIds: string[];
  failureReasons: string[];
  failedUrl?: string;
  /** The folder the photos are in, only while ALL of them are in that one. */
  folderName?: string;
};

export type RunTotals = {
  /** Count one run over the photos in `ids`; null for a run that threw. A photo
   *  tried again is judged by its latest run. */
  add(ids: string[], part: RunPart | null): void;
  /** One photo has arrived while its run is still going. Only takes it off the
   *  unsaved list; the run's own result is still what gets counted. */
  arrived(id: string): void;
  summary(): RunSummary;
};

/** `all` is every photo the guest asked for, so photos no run has reached yet
 *  are listed as unsaved too. */
export function createRunTotals(all: string[] = []): RunTotals {
  const unsaved = new Set(all);
  const failed = new Set<string>();
  const failureReasons: string[] = [];
  let saved = 0;
  let skipped = 0;
  let failedUrl: string | undefined;
  // Where photos have landed; a ZIP has no folder name.
  const places = new Set<string | undefined>();
  return {
    add(ids, part) {
      saved += part?.saved ?? 0;
      skipped += part?.skipped ?? 0;
      for (const id of ids) {
        unsaved.delete(id);
        failed.delete(id);
      }
      for (const id of part ? (part.unsavedIds ?? part.failedIds ?? []) : ids) unsaved.add(id);
      for (const id of part ? (part.failedIds ?? []) : ids) failed.add(id);
      for (const reason of part?.failureReasons ?? []) noteFailureReason(failureReasons, reason);
      failedUrl ??= part?.failedUrl;
      if (part && part.saved + part.skipped > 0) places.add(part.folderName);
    },
    arrived: (id) => void unsaved.delete(id),
    summary: () => ({
      saved,
      skipped,
      failed: failed.size,
      failedIds: [...failed],
      unsavedIds: [...unsaved],
      failureReasons: [...failureReasons],
      failedUrl,
      folderName: places.size === 1 ? [...places][0] : undefined,
    }),
  };
}
