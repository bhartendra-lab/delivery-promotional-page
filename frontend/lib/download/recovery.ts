/**
 * What a guest can do after a download method stops working.
 *
 * PURE: it is handed what the browser has and answers with plans and words. No
 * guest may be left without a next step, so `offerRecovery` always returns at
 * least one of a folder, a ZIP, the browser's own downloads, or `stuck` with a
 * sentence saying how to carry on.
 *
 * Every offer is a button. Browsers open a picker only from a tap, and the tap
 * that started the failed method is long gone.
 */

import type { StopReason } from "./failure-step.ts";
import { planDownload, type DownloadPlan, type DownloadTier, type PlanSource } from "./plan.ts";

type Leftovers = {
  sources: PlanSource[];
  /** The photos still to save. */
  only: ReadonlySet<string>;
  tier: DownloadTier;
  memoryCap: number;
};

/**
 * The ZIP to fall back to. In memory when one ZIP fits under the cap: the "save
 * ZIP to disk" picker writes through the same browser file system that has just
 * failed. That picker is tried only for a larger set, and not at all once
 * permission was refused or it has already failed. Always a real plan, so the
 * memory cap always applies; `method` is "blocked" when nothing fits.
 */
export function planZipFallback({
  savePicker,
  permissionRefused,
  diskZipFailed,
  ...left
}: Leftovers & {
  /** The browser has a "save ZIP to disk" picker. */
  savePicker: boolean;
  permissionRefused: boolean;
  diskZipFailed: boolean;
}): DownloadPlan {
  const plan = (capability: "memoryZip" | "streamZip") =>
    planDownload({ items: left.sources, only: left.only, tier: left.tier, memoryCap: left.memoryCap, capability });
  const inMemory = plan("memoryZip");
  const diskWorthTrying = savePicker && !permissionRefused && !diskZipFailed;
  return inMemory.method === "memoryZip" || !diskWorthTrying ? inMemory : plan("streamZip");
}

export type RecoveryKind =
  /** Nothing could be saved in the folder, or it could not be opened at all. */
  | "folder"
  /** The folder worked and then stopped. */
  | "lost"
  /** The folder is fine; some files in it could not be written. */
  | "files"
  /** The ZIP could not be written to disk. */
  | "zip"
  | "diskFull";

export const recoveryKind = (method: "directory" | "streamZip", stopped?: StopReason): RecoveryKind => {
  if (stopped?.kind === "diskFull") return "diskFull";
  if (method === "streamZip") return "zip";
  return !stopped ? "files" : stopped.kind === "lost" ? "lost" : "folder";
};

export type Recovery = {
  kind: RecoveryKind;
  remaining: number;
  /** Save into a folder the guest picks next. */
  folder: DownloadPlan | null;
  zip: DownloadPlan | null;
  /** Hand the photos to the browser's own download manager. */
  native: boolean;
  /** No ZIP can hold what is left: say how else to carry on. */
  tooLargeToZip: boolean;
};

export function offerRecovery({
  kind,
  method,
  folderPicker,
  savePicker,
  permissionRefused,
  diskZipFailed,
  nativeDownloads,
  ...left
}: Leftovers & {
  kind: RecoveryKind;
  /** The method that failed. */
  method: "directory" | "streamZip";
  folderPicker: boolean;
  savePicker: boolean;
  permissionRefused: boolean;
  diskZipFailed: boolean;
  /** `canDownloadNatively()`, and not on iOS. */
  nativeDownloads: boolean;
}): Recovery {
  const remaining = left.sources.filter((source) => left.only.has(source.mediaId)).length;
  const same = (capability: "directory" | "streamZip") =>
    planDownload({ items: left.sources, only: left.only, tier: left.tier, memoryCap: left.memoryCap, capability });
  if (kind === "diskFull") {
    // Another method would meet the same full disk, so only the same one is
    // offered: after making room, or somewhere with more of it.
    return {
      kind,
      remaining,
      folder: method === "directory" ? same("directory") : null,
      zip: method === "streamZip" ? same("streamZip") : null,
      native: false,
      tooLargeToZip: false,
    };
  }
  const zip = planZipFallback({ ...left, savePicker, permissionRefused, diskZipFailed });
  const tooLargeToZip = zip.method === "blocked";
  return {
    kind,
    remaining,
    folder: folderPicker ? same("directory") : null,
    zip: tooLargeToZip ? null : zip,
    native: tooLargeToZip && nativeDownloads,
    tooLargeToZip,
  };
}

const count = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "photo" : "photos"}`;

export function recoveryCopy(
  { kind, remaining, folder, tooLargeToZip, native }: Recovery,
  { saved, skipped, folderName }: { saved: number; skipped: number; folderName?: string },
): { title: string; lines: string[] } {
  const where = folderName ? ` in “${folderName}”` : "";
  const have = saved + skipped;
  const left = `${count(remaining)} still to save.`;
  const kept = have > 0 ? [`${count(have)} saved${where}. ${left}`] : [];
  const title: Record<RecoveryKind, string> = {
    folder: "Couldn't save to that folder",
    lost: "The folder stopped working",
    files: "Some photos weren't saved",
    zip: "Couldn't save the ZIP file",
    diskFull: "Your device is out of space",
  };
  const why: Record<RecoveryKind, string> = {
    folder: folder
      ? "Your browser couldn't save photos there. Try another folder, such as a new one inside Downloads or Pictures."
      : "Your browser couldn't save photos there.",
    lost: "Your browser can no longer save photos there.",
    files: "Your browser couldn't write some of the files.",
    zip: "Your browser couldn't write the ZIP file there.",
    diskFull: folder
      ? "Free up some space, then choose a folder to save the rest."
      : "Free up some space, then try again.",
  };
  const lines = [...kept, why[kind]];
  if (tooLargeToZip) {
    lines.push(
      native
        ? "These photos are too large to save as a ZIP on this device, but your browser can download them one at a time."
        : folder
          ? "These photos are too large to save as a ZIP on this device. Choose another folder, select fewer photos, or open the gallery on a computer."
          : "These photos are too large to save as a ZIP on this device. Select fewer photos, or open the gallery on a computer.",
    );
  }
  return { title: title[kind], lines };
}
