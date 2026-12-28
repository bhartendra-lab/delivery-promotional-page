/**
 * One attempt at saving into a folder, and what is remembered afterwards.
 *
 *  - the FOLDER is remembered once a photo is in it, not when it is picked, and
 *    forgotten when nothing could be saved there;
 *  - the BROWSER is only marked when it refused permission outright. A folder
 *    that merely failed says nothing about the next one.
 *
 * `memory` is injected so this runs under `node --test`.
 */

import {
  countSkippable,
  runDirectoryDownload,
  scanExisting,
  type EngineResult,
} from "./engines.ts";

export type FolderMemory = {
  rememberFolder(): void;
  forgetFolder(): void;
  rememberRefusal(): void;
  forgetRefusal(): void;
};

export async function runFolderAttempt({
  memory,
  onSkippable,
  ...run
}: Omit<Parameters<typeof runDirectoryDownload>[0], "existing" | "onFirstSave"> & {
  memory: FolderMemory;
  /** Told how many photos the folder already has, before anything is fetched. */
  onSkippable?: (count: number) => void;
}): Promise<EngineResult> {
  const existing = await scanExisting(run.dir, run.items);
  const skippable = countSkippable(run.items, existing);
  if (skippable > 0) onSkippable?.(skippable);
  const result = await runDirectoryDownload({
    ...run,
    existing,
    // At the first photo rather than at the end: a long download that is cut
    // short is exactly the one worth coming back to.
    onFirstSave: () => {
      memory.rememberFolder();
      memory.forgetRefusal();
    },
  });
  if (result.stopped?.kind === "unusable") {
    memory.forgetFolder();
    if (result.stopped.permissionRefused) memory.rememberRefusal();
  }
  return result;
}
