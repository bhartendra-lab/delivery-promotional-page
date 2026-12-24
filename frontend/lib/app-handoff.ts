/**
 * Pure. "Continue in the app" or "Continue in browser" (the guest app,
 * Phase 8). Every phone or tablet visitor is asked; desktops never are.
 *
 * Choosing the app goes through the neutral handoff domain
 * (open.vyavasth.in). iOS opens an installed app from a universal link only
 * when the tap goes to a DIFFERENT domain from the current page, and the
 * gallery lives on deliver.vyavasth.in and on studios' own domains — so a link
 * to /e/<uid> on the handoff host is what lets Safari hand over. When the app
 * is not installed, that page sends the guest to the right store.
 *
 * Uses the two sanctioned UA reads from download/capability.ts. Here they DO
 * decide behaviour, deliberately: whether to offer the app is a question about
 * the device, and a wrong answer only costs one extra choice.
 *
 * No aliased imports: tested under node --test.
 */
import { isIOSFrom, isMobileFrom } from "./download/capability.ts";

export const HANDOFF_HOST = "open.vyavasth.in";
export const SESSION_KEY_PREFIX = "vy-app-handoff:";
/** On a gallery link reopened from an in-app browser: the guest already chose
 *  the browser there, so the real one does not ask again. Removed on arrival. */
export const BROWSER_CHOSEN_PARAM = "vy_browser";

/** Pure. `href` carrying that answer. */
export function withBrowserChosen(href: string): string {
  const url = new URL(href);
  url.searchParams.set(BROWSER_CHOSEN_PARAM, "1");
  return url.href;
}

/**
 * STORES. `playPackage` also names the app in assetlinks.json, which must be
 * served BEFORE the listing is public (Play testers, App Link checks), so
 * Android is sent to Play only once `playStoreLive` is on
 * (NEXT_PUBLIC_PLAY_STORE_LIVE=1). `appStoreId` exists only for the App Store
 * listing (NEXT_PUBLIC_APPLE_APP_ID drives the association file), so set it
 * once the app is live there.
 *
 * `androidApkUrl` / `iosManifestUrl`: DIRECT INSTALL, the stopgap until the
 * app is in the stores. Android downloads the APK from our CDN; iOS installs
 * an Ad Hoc build through an itms-services manifest (which needs a paid Apple
 * account and the device registered, so it stays unset until then). When set,
 * direct install wins over the store: remove them once the listings are live.
 */
export type HandoffEnv = {
  enabled: boolean;
  /** Only these platforms are asked (unset: every platform with an install
   *  route). Lets the sheet go live on iPhones while Android waits for Play. */
  platforms?: readonly HandoffPlatform[];
  appStoreId?: string | null;
  playPackage?: string | null;
  playStoreLive?: boolean;
  androidApkUrl?: string | null;
  iosManifestUrl?: string | null;
};
export const APP_PACKAGE = "in.vyavasth.gallery";

/** How "Continue in the app" gets the app onto this phone. */
export type InstallRoute = "store" | "direct";
export function installRoute(platform: HandoffPlatform | null, env: HandoffEnv): InstallRoute | null {
  if (platform === "android") return env.androidApkUrl ? "direct" : env.playPackage && env.playStoreLive ? "store" : null;
  if (platform === "ios") return env.iosManifestUrl ? "direct" : env.appStoreId ? "store" : null;
  return null;
}
export type HandoffPlatform = "ios" | "android";

/** The phone/tablet platform, or null for a desktop (never asked). */
export function handoffPlatform({ ua, uaMobile, maxTouchPoints }: { ua: string; uaMobile?: boolean; maxTouchPoints: number }): HandoffPlatform | null {
  if (isIOSFrom(ua, maxTouchPoints)) return "ios";
  if (/Android/i.test(ua) && isMobileFrom(ua, uaMobile ?? undefined)) return "android";
  // Android tablets report no "Mobi" but do say Android.
  if (/Android/i.test(ua)) return "android";
  return null;
}

export function shouldOfferAppHandoff({
  ua,
  uaMobile,
  maxTouchPoints,
  env,
  event,
  sessionChoice,
}: {
  ua: string;
  uaMobile?: boolean;
  maxTouchPoints: number;
  env: HandoffEnv;
  event: { is_active?: boolean; gallery_publish_status?: string };
  /** What this browser session already chose for this event, if anything. */
  sessionChoice: string | null;
}): boolean {
  if (!env.enabled) return false;
  if (sessionChoice) return false;
  if (event.is_active === false || event.gallery_publish_status === "expired") return false;
  const platform = handoffPlatform({ ua, uaMobile, maxTouchPoints });
  if (platform && env.platforms && !env.platforms.includes(platform)) return false;
  return installRoute(platform, env) !== null;
}

/**
 * Pure. What the one opening dialog shows (AppHandoffSheet):
 *
 *   choice  "Continue in the app" and "Continue in browser"
 *   leave   only the browser: inside another app's browser, app not on offer
 *   none    nothing
 *
 * Inside another app's browser (WhatsApp, Instagram) it always shows, whatever
 * was chosen before: photos do not save there and the camera may not open, so
 * being on this page again means the last choice did not get the guest out.
 */
export function handoffDialog({
  canOfferApp,
  inApp,
  sessionChoice,
  stayedHere,
}: {
  canOfferApp: boolean;
  inApp: boolean;
  sessionChoice: string | null;
  /** The guest could not get out and chose to carry on here (never iPhone). */
  stayedHere: boolean;
}): "choice" | "leave" | "none" {
  if (inApp) return stayedHere ? "none" : canOfferApp ? "choice" : "leave";
  return canOfferApp && !sessionChoice ? "choice" : "none";
}

export const handoffUrl = (uid: string, src = "web") => `https://${HANDOFF_HOST}/e/${encodeURIComponent(uid)}${src ? `?src=${src}` : ""}`;

export const appStoreUrl = (appStoreId: string) => `https://apps.apple.com/app/id${appStoreId}`;

/** Play with the install referrer the app reads on first launch (vy_uid). */
export function buildPlayUrl(pkg: string, uid: string): string {
  const referrer = encodeURIComponent(`vy_uid=${uid}&utm_source=gallery`);
  return `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&referrer=${referrer}`;
}

/** Opens the app at this event when installed, else `fallback` (default:
 *  Play with the referrer; in direct mode, the APK, which starts its download).
 *  The app's own scheme, not https: that needs no domain verification, which a
 *  phone does at install time and may have failed. Android throws the WHOLE
 *  link away over one key it does not know (there is no "host="), and then
 *  neither the app nor the fallback opens: the tests hold every intent to that. */
export function buildIntentUrl(pkg: string, uid: string, fallback: string = buildPlayUrl(pkg, uid)): string {
  return `intent://event/${encodeURIComponent(uid)}#Intent;scheme=vyavasth;package=${pkg};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

/** The Play Store app itself, at our listing with the same referrer. For in-app
 *  browsers, which hand an intent over but may not follow its fallback URL. */
export function buildPlayIntentUrl(pkg: string, uid: string): string {
  const play = buildPlayUrl(pkg, uid);
  return `intent://${play.replace("https://", "")}#Intent;scheme=https;package=com.android.vending;S.browser_fallback_url=${encodeURIComponent(play)};end`;
}

/** iOS over-the-air install of an Ad Hoc build (manifest must be https). */
export const itmsServicesUrl = (manifestUrl: string) => `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}`;

/** Where the fallback page /e/<uid> sends a visitor the app did not catch. */
export function fallbackTarget({ platform, uid, env, galleryBase }: { platform: HandoffPlatform | null; uid: string; env: HandoffEnv; galleryBase: string }): string {
  // Direct install: the gallery itself offers the download and the steps.
  const route = installRoute(platform, env);
  if (route === "store" && platform === "ios" && env.appStoreId) return appStoreUrl(env.appStoreId);
  if (route === "store" && platform === "android" && env.playPackage) return buildPlayUrl(env.playPackage, uid);
  return `${galleryBase.replace(/\/$/, "")}/event/${encodeURIComponent(uid)}`;
}
