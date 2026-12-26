/**
 * What a failed download looked like, in a shape worth emailing.
 *
 * The download code decides nothing here — it only describes. Who is told, and
 * how, belongs to the surface that owns the download: the guest gallery reports
 * failures to the team, the studio dashboard does not.
 *
 * `describeBrowser` and `describeDevice` read the user agent, which
 * `capability.ts` forbids for anything that changes behaviour. That rule is
 * intact: these only produce words for a human reading a failure report.
 *
 * No aliased imports — this module is unit-tested under `node --test`.
 */

import { detectInAppBrowser } from "../in-app-browser.ts";
import type { DownloadStep } from "./failure-step.ts";

export type DownloadFailure = {
  /** One photo, or a multi-photo run through the pre-flight modal. */
  kind: "single" | "bulk";
  /**
   * Where it went wrong:
   *  - `prepare`  the selection could not be resolved, nothing was fetched
   *  - `run`      the whole run threw
   *  - `partial`  the run finished but some photos could not be fetched
   *  - `save`     a single photo could not be fetched or handed to the browser
   */
  stage: "prepare" | "run" | "partial" | "save";
  /** The thrown error, already flattened by `describeError`. */
  error?: string;
  /** Distinct per-photo reasons from a run that lost some of its photos. */
  reasons?: string[];
  /** One photo that could not be fetched. The reporter probes it to tell a
   *  blocked response from an unreachable host — the error alone cannot. */
  url?: string;
  /** The Guest was given another way to save it (the press-and-hold view). */
  recovered?: boolean;
  method?: string;
  /** The step that failed, where the engine knows it. */
  step?: DownloadStep;
  /** The method the guest went on to after this one failed. Null when they were
   *  offered another and left; absent when there was nothing to offer. */
  movedTo?: string | null;
  /** The page is closing: send now, without the usual pause and checks. */
  leaving?: boolean;
  tier?: string;
  total?: number;
  saved?: number;
  failed?: number;
  skipped?: number;
};

/** Most distinct per-photo reasons worth carrying: past a handful they repeat. */
export const MAX_FAILURE_REASONS = 5;

/** Add a reason to a bounded, de-duplicated list. */
export function noteFailureReason(reasons: string[], reason: string): void {
  if (reasons.length >= MAX_FAILURE_REASONS || reasons.includes(reason)) return;
  reasons.push(reason);
}

/** Flatten anything thrown into `"Name: message"`. */
export function describeError(err: unknown): string {
  if (err instanceof Error) return err.message ? `${err.name}: ${err.message}` : err.name;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

/**
 * Pure. Whether probing the photo can explain this failure. Not when the FILE
 * failed: the photo was fine, and a report saying "host reachable, so the photo
 * was refused" sends whoever reads it after the wrong thing.
 */
export function photoWasAtFault(failure: DownloadFailure): boolean {
  return !failure.step || failure.step === "fetch" || failure.step === "read";
}

const STEP_WORDS: Record<DownloadStep, string> = {
  open: "opening the file",
  fetch: "fetching the photo",
  read: "receiving the photo",
  write: "writing the file",
  close: "finishing the file",
};

/** Pure. The report's own words, all in fields the backend already shows. */
export function reportWords(failure: DownloadFailure): {
  outcome: "recovered" | "failed";
  stage: string;
  method: string | undefined;
} {
  const { method, movedTo } = failure;
  return {
    outcome: failure.recovered || movedTo ? "recovered" : "failed",
    stage: failure.step ? `${failure.stage}, while ${STEP_WORDS[failure.step]}` : failure.stage,
    method:
      movedTo === undefined
        ? method
        : movedTo === null
          ? `${method}, guest did not move to another method`
          : `${method}, then guest moved to ${movedTo}`,
  };
}

const version = (ua: string, pattern: RegExp): string => {
  const match = pattern.exec(ua);
  return match?.[1] ? ` ${match[1].replace(/_/g, ".")}` : "";
};

/**
 * Pure. The browser a user agent belongs to, in-app browsers first: a gallery
 * link opened from WhatsApp or Instagram runs inside that app's own web view,
 * which announces itself on top of the real engine's tokens and is the likeliest
 * place for a download to go wrong.
 */
export function describeBrowser(ua: string): string {
  const inApp = detectInAppBrowser(ua);
  if (inApp?.app) return inApp.app === "Google app" ? "Google app browser" : `${inApp.app} in-app browser`;

  // OEM browsers built on Chromium carry a "Chrome/" token of their own, so
  // they have to be named before Chrome is.
  if (/HeyTapBrowser/i.test(ua)) return `HeyTap Browser (OPPO)${version(ua, /HeyTapBrowser\/([\d.]+)/i)}`;
  if (/VivoBrowser/i.test(ua)) return `vivo Browser${version(ua, /VivoBrowser\/([\d.]+)/i)}`;
  if (/CriOS/i.test(ua)) return `Chrome (iOS)${version(ua, /CriOS\/([\d.]+)/i)}`;
  if (/FxiOS/i.test(ua)) return `Firefox (iOS)${version(ua, /FxiOS\/([\d.]+)/i)}`;
  if (/EdgiOS|EdgA|Edg\//i.test(ua)) return `Edge${version(ua, /Edg(?:iOS|A)?\/([\d.]+)/i)}`;
  if (/SamsungBrowser/i.test(ua)) return `Samsung Internet${version(ua, /SamsungBrowser\/([\d.]+)/i)}`;
  if (/MiuiBrowser/i.test(ua)) return `Mi Browser${version(ua, /MiuiBrowser\/([\d.]+)/i)}`;
  if (/UCBrowser/i.test(ua)) return `UC Browser${version(ua, /UCBrowser\/([\d.]+)/i)}`;
  if (/OPR\/|OPT\//i.test(ua)) return `Opera${version(ua, /OP[RT]\/([\d.]+)/i)}`;
  // Any other app's embedded web view, which we can't put a name to.
  if (inApp?.platform === "android") return `Android in-app browser (WebView)${version(ua, /Chrome\/([\d.]+)/i)}`;
  if (inApp?.platform === "ios") return "iOS in-app browser (WebView)";
  if (/Firefox\//i.test(ua)) return `Firefox${version(ua, /Firefox\/([\d.]+)/i)}`;
  if (/Chrome\//i.test(ua)) return `Chrome${version(ua, /Chrome\/([\d.]+)/i)}`;
  if (/Safari\//i.test(ua)) return `Safari${version(ua, /Version\/([\d.]+)/i)}`;
  return "Unknown browser";
}

/**
 * Pure. The iOS version behind a user agent, with a leading space.
 *
 * Since iOS 26 the "OS 18_x" token is FROZEN — an iPhone on iOS 27 still says
 * 18_7 — so it cannot be trusted on its own. Safari's own "Version/" number
 * kept moving and has matched the iOS version since then, so it wins where it
 * is present. Other iOS browsers carry no such number: for them a frozen-range
 * token is reported as a floor rather than as a fact.
 */
function iosVersion(ua: string): string {
  const token = /OS (\d+)_(\d+)(?:_(\d+))?/i.exec(ua);
  const safari = /Version\/(\d+)\.(\d+)/i.exec(ua);
  if (safari && Number(safari[1]) >= 26) return ` ${safari[1]}.${safari[2]}`;
  if (!token) return "";
  const stated = ` ${token.slice(1).filter(Boolean).join(".")}`;
  const frozen = Number(token[1]) === 18 && Number(token[2]) >= 6;
  return frozen && !safari ? `${stated} or later` : stated;
}

/**
 * The handset model in an Android user agent, or "". Segments after the
 * Android version are walked rather than the first one taken: older and OEM
 * browsers put a "U" security flag and a locale ("en-us") in front of the
 * model, and Chrome's reduced agent has only the placeholder "K".
 */
function androidModelFromUa(ua: string): string {
  const inside = /\(([^)]*Android[^)]*)\)/i.exec(ua)?.[1] ?? "";
  const segments = inside.split(";").map((s) => s.trim().replace(/\s+Build\/.*$/i, ""));
  const start = segments.findIndex((s) => /^Android\b/i.test(s));
  for (const segment of segments.slice(start + 1)) {
    if (!segment || segment === "K" || segment === "U" || segment === "wv") continue;
    if (/^[a-z]{2,3}([-_][a-z]{2,4})?$/i.test(segment)) continue; // a locale
    return segment;
  }
  return "";
}

/**
 * Pure. The phone (or computer) a user agent belongs to. `model` is the Client
 * Hints answer where the browser offers one: Chrome on Android has frozen the
 * model in its user agent to the letter "K", so the hint is the only way to
 * learn the handset there.
 */
export function describeDevice(ua: string, maxTouchPoints = 0, model?: string): string {
  if (/iPhone|iPod/i.test(ua)) return `iPhone, iOS${iosVersion(ua)}`;
  // iPadOS 13+ reports a desktop Mac user agent; a Mac with a touchscreen is
  // the giveaway (see `isIOSFrom`).
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) {
    return `iPad, iPadOS${/iPad/i.test(ua) ? iosVersion(ua) : ""}`;
  }
  if (/Android/i.test(ua)) {
    const handset = model?.trim() || androidModelFromUa(ua);
    return `${handset || "Android phone"}, Android${version(ua, /Android ([\d.]+)/i)}`;
  }
  if (/Windows/i.test(ua)) return "Windows computer";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/CrOS/i.test(ua)) return "Chromebook";
  if (/Linux/i.test(ua)) return "Linux computer";
  return "Unknown device";
}
