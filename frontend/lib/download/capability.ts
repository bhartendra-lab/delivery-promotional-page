/**
 * What this browser can actually do with a bulk download, and the two memory
 * ceilings that follow from it.
 *
 * THE RULE THIS MODULE EXISTS TO ENFORCE: capability decides behaviour,
 * platform decides only the wording of an explanation. Every branch in the
 * executable logic keys off a feature probe; the only thing an operating-system
 * check may influence is which sentence a human reads.
 *
 * Getting that backwards is how this feature rots. A user-agent string cannot
 * tell you that Chrome on iPhone is WebKit with no File System Access, and it
 * cannot tell you that Chrome on Android gained it in v132. So `saveCapability`
 * never reads the user agent to decide what a browser CAN do; the reads that
 * exist are marked, feed copy selection and a memory constant, and — the one
 * exception below — name a browser whose pickers are known to refuse.
 *
 * TWO EXCEPTIONS, deliberate and contained. Samsung Internet's pickers are
 * known to refuse every write (see `refusesPickersFrom`). And, in
 * `resolveSaveCapability`: the
 * `"share"` capability is only chosen on iOS. The share sheet exists on Android
 * and desktop too, where an ordinary download already works and the sheet would
 * be a worse save. What makes it the right save on iOS is not something a
 * feature probe can see: an `<a download>` click there succeeds as far as
 * script can tell, and then either files the photo under Downloads or navigates
 * the gallery away to a bare file page (see `share.ts`).
 *
 * No aliased imports: `lib/download/*.test.ts` runs under `node --test`, which
 * cannot resolve `@/`.
 */

import { canShareFiles } from "./share.ts";

// The type lives in ./types.ts so plan.ts (pure, shared with the mobile app)
// imports nothing browser-specific. Re-exported for existing imports.
import type { SaveCapability } from "./types.ts";
export type { SaveCapability };

/** The globals the probe looks at. A plain object so a test can stand in for
 *  `window` without a DOM. */
export type PickerHost = {
  showDirectoryPicker?: unknown;
  showSaveFilePicker?: unknown;
};

/**
 * Pure. The probe itself, over an explicit host object.
 *
 * Note that a `"directory"` answer is necessary but NOT sufficient: the API also
 * requires a secure context and throws inside a cross-origin iframe. The engine
 * must still catch the picker throwing and degrade — see `runDirectoryDownload`.
 */
export function probeSaveCapability(host: PickerHost | undefined | null): SaveCapability {
  if (!host) return "memoryZip";
  if (typeof host.showDirectoryPicker === "function") return "directory";
  if (typeof host.showSaveFilePicker === "function") return "streamZip";
  return "memoryZip";
}

/**
 * Pure. The probe's answer, overridden on an iOS device that can share files —
 * the module comment explains why this one decision reads the platform.
 */
export function resolveSaveCapability(
  host: PickerHost | undefined | null,
  {
    ios,
    sharesFiles,
    pickersRefused = false,
  }: {
    ios: boolean;
    sharesFiles: boolean;
    /** This browser offered the pickers before and then refused to write
     *  through them — see `rememberPickersRefused`. */
    pickersRefused?: boolean;
  },
): SaveCapability {
  if (ios && sharesFiles) return "share";
  if (pickersRefused) return "memoryZip";
  return probeSaveCapability(host);
}

/**
 * A capability probe can only see that the pickers EXIST. Samsung Internet 30
 * offers the folder picker and then refuses ("NotAllowedError … not allowed by
 * the user agent or the platform") to save anything into the folder the guest
 * picked — which nothing short of trying can discover. When that happens the
 * browser is remembered here, so its next download is planned as a ZIP from
 * the start instead of walking the guest through a picker that cannot work.
 */
const PICKERS_REFUSED_KEY = "vy-dl-pickers-refused";

function pickersRefused(): boolean {
  if (typeof navigator !== "undefined" && refusesPickersFrom(navigator.userAgent ?? "")) return true;
  try {
    return window.localStorage.getItem(PICKERS_REFUSED_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Pure. Browsers KNOWN to offer the folder picker and then refuse every write
 * into it — the second, and last, contained user-agent exception.
 *
 * `rememberPickersRefused` already stops a browser asking twice, but only after
 * it has walked each new Guest through a picker that cannot work: choose a
 * folder, grant access, be told it failed, tap Download again. Every Samsung
 * Internet 29–31 folder download in the reports since October was refused this
 * way (`NotAllowedError` on `getFileHandle`/`getDirectoryHandle`) and none ever
 * succeeded, so for Samsung Internet the answer is known before the click.
 * Remove this when a Samsung Internet release is seen writing into a picked
 * folder.
 */
export function refusesPickersFrom(ua: string): boolean {
  return /SamsungBrowser\//i.test(ua);
}

/** Record that this browser's pickers refuse to write, and re-probe. */
export function rememberPickersRefused(): void {
  try {
    window.localStorage.setItem(PICKERS_REFUSED_KEY, "1");
  } catch {
    /* storage blocked — this visit is still re-planned; the next may ask again */
  }
  memoised = "memoryZip";
}

let memoised: SaveCapability | null = null;

/**
 * Memoised probe against the real `window`. Server-side it answers
 * `"memoryZip"` — the most conservative option — and deliberately does NOT
 * memoise that answer, so the first client-side call still probes for real.
 */
export function saveCapability(): SaveCapability {
  if (typeof window === "undefined") return "memoryZip";
  if (memoised === null) {
    memoised = resolveSaveCapability(window as unknown as PickerHost, {
      ios: isIOS(),
      sharesFiles: canShareFiles(),
      pickersRefused: pickersRefused(),
    });
  }
  return memoised;
}

/* ── The two sanctioned user-agent reads ─────────────────────────────────── */

/** Pure. iOS detection over an explicit UA + touch-point count. */
export function isIOSFrom(ua: string, maxTouchPoints: number): boolean {
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports a desktop Mac user agent. A Mac with a touchscreen is
  // the giveaway, because none exist. This still only selects a sentence.
  return /Macintosh/i.test(ua) && maxTouchPoints > 1;
}

/** Pure. Mobile detection over an explicit UA + the Client Hints answer. */
export function isMobileFrom(ua: string, uaDataMobile: boolean | undefined): boolean {
  if (typeof uaDataMobile === "boolean") return uaDataMobile;
  return /Mobi|Android|iPhone|iPad|iPod/i.test(ua);
}

/**
 * MESSAGING ONLY. Never gate behaviour on this — gate on `saveCapability()`.
 *
 * It exists for exactly one reason: so we never tell an iPhone user to install
 * Chrome. Every browser on iOS is WebKit underneath, so that advice is not
 * merely unhelpful there, it is wrong. On desktop Firefox the same sentence is
 * genuinely actionable, which is why the alert has two copy variants and one id.
 */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return isIOSFrom(navigator.userAgent, navigator.maxTouchPoints ?? 0);
}

/** Used only to pick a memory ceiling (see MEMORY_ZIP_CAP_*). Not a gate. */
export function isMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return isMobileFrom(navigator.userAgent, uaData?.mobile);
}

/* ── Memory ceilings ─────────────────────────────────────────────────────── */

/**
 * Empirical ceilings, not measured limits. Mobile Safari terminates a tab
 * somewhere above ~1 GB resident, and the ZIP output Blob is only part of the
 * pressure (the fetched images are held too), so 300 MB leaves real headroom.
 * Named constants on purpose — do not scatter these numbers.
 */
export const MEMORY_ZIP_CAP_MOBILE = 300 * 1024 * 1024;
export const MEMORY_ZIP_CAP_DESKTOP = 1024 * 1024 * 1024;

/**
 * Everything `planDownload` needs to know about this device, resolved in one
 * place so the planner itself stays pure and testable. This is the seam: the
 * planner receives values, never probes.
 */
export type DownloadEnvironment = {
  capability: SaveCapability;
  memoryCap: number;
  /** Copy selection only. */
  ios: boolean;
};

/**
 * How ONE photo is saved here. Bulk downloads are planned by `planDownload`;
 * a single photo has no plan, only this.
 *
 *  - `share`     iOS with a share sheet: straight to Photos.
 *  - `hold`      iOS without one (an old iOS, a stripped web view): show the
 *                photo and let the Guest press and hold to save it. Anything
 *                rather than the `<a download>` click that navigates away.
 *  - `download`  everywhere else: the browser's own download.
 */
export type SingleSaveMode = "share" | "hold" | "download";

export function singleSaveMode(): SingleSaveMode {
  if (!isIOS()) return "download";
  return saveCapability() === "share" ? "share" : "hold";
}

export function downloadEnvironment(): DownloadEnvironment {
  return {
    capability: saveCapability(),
    memoryCap: isMobile() ? MEMORY_ZIP_CAP_MOBILE : MEMORY_ZIP_CAP_DESKTOP,
    ios: isIOS(),
  };
}
