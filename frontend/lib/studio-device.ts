// lib/studio-device.ts — which device the studio is on, for two things only:
//
//  1. Uploading. Phones add photos with the Studio app, not in the browser
//     (useStudioPhone.ts); tablets and computers upload here. It is about the
//     DEVICE, never the window's width: a narrow window on a computer uploads.
//  2. The free first event, which is once per device. The dashboard sends a
//     random id of its own (X-Vy-Device) and the API keeps only its hash, only
//     when the offer is claimed (coupon-claims in the backend).
//
// The first half is PURE and tested under node --test (no aliased imports).

import { isIOSFrom } from "./download/capability.ts";

export type StudioDevice = "phone" | "tablet" | "computer";

export type DeviceSigns = {
  ua: string;
  uaMobile?: boolean;
  maxTouchPoints?: number;
  /** The screen's shorter side, in CSS pixels. */
  shortSide?: number;
};

/**
 * Pure. iPhones, and Android devices that call themselves mobile, are phones;
 * an iPad or any other Android device is a tablet. A phone asked for the
 * "desktop site" sends a computer's user agent, so a touch screen no wider
 * than a phone's counts as one too.
 */
export function studioDeviceFrom({ ua, uaMobile, maxTouchPoints = 0, shortSide }: DeviceSigns): StudioDevice {
  if (/iPhone|iPod/i.test(ua)) return "phone";
  if (/Android/i.test(ua)) return uaMobile === true || /Mobi/i.test(ua) ? "phone" : "tablet";
  if (maxTouchPoints > 1 && typeof shortSide === "number" && shortSide > 0 && shortSide <= 500) return "phone";
  if (isIOSFrom(ua, maxTouchPoints)) return "tablet";
  return "computer";
}

/** Pure. Which store this phone uses. */
export function phoneStoreFrom({ ua }: { ua: string }): "ios" | "android" {
  return /Android|Linux/i.test(ua) ? "android" : "ios";
}

/* ── The Studio app ────────────────────────────────────────────────────── */

export const STUDIO_APP_IOS_URL = "https://apps.apple.com/app/id6837631368";
export const STUDIO_APP_PACKAGE = "in.vyavasth.studio";
export const STUDIO_APP_ANDROID_URL = `https://play.google.com/store/apps/details?id=${STUDIO_APP_PACKAGE}`;

export const studioAppStoreUrl = (store: "ios" | "android") => (store === "ios" ? STUDIO_APP_IOS_URL : STUDIO_APP_ANDROID_URL);

/**
 * Opens an installed Studio app at this event. Its own scheme, not https: that
 * needs no domain verification. On Android the intent goes to Play when the
 * app is not installed; iOS has no fallback, so the store button stands beside it.
 */
export function studioAppEventUrl(store: "ios" | "android", bookingId: string): string {
  const path = `dashboard/events/${encodeURIComponent(bookingId)}`;
  if (store === "ios") return `vyavasth-studio://${path}`;
  return `intent://${path}#Intent;scheme=vyavasth-studio;package=${STUDIO_APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(STUDIO_APP_ANDROID_URL)};end`;
}

/* ── In the browser ────────────────────────────────────────────────────── */

export function currentStudioDevice(): StudioDevice {
  if (typeof navigator === "undefined") return "computer";
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return studioDeviceFrom({
    ua: nav.userAgent,
    uaMobile: nav.userAgentData?.mobile,
    maxTouchPoints: nav.maxTouchPoints ?? 0,
    shortSide: typeof screen === "undefined" ? undefined : Math.min(screen.width, screen.height),
  });
}

export const DEVICE_HEADER = "X-Vy-Device";
export const DEVICE_COOKIE = "vy_device";
const DEVICE_ID = /^[A-Za-z0-9-]{16,64}$/;

/** Pure. The id in a document.cookie string, or null. */
export function deviceIdFromCookies(cookies: string): string | null {
  const entry = cookies.split("; ").find((part) => part.startsWith(`${DEVICE_COOKIE}=`));
  const value = entry?.slice(DEVICE_COOKIE.length + 1) ?? "";
  return DEVICE_ID.test(value) ? value : null;
}

export const isDeviceId = (value: unknown): value is string => typeof value === "string" && DEVICE_ID.test(value);

function newDeviceId(): string {
  // randomUUID exists on secure pages only (not on http://192.168.x.x in development).
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

let remembered: string | null = null;

/**
 * This browser's own random id, made on first use. Kept in a cookie and in
 * localStorage, each restoring the other, and never removed on sign-out: the
 * next studio on this device is on the same device. Null where neither can be
 * read (the server).
 */
export function studioDeviceId(): string | null {
  if (typeof document === "undefined") return null;
  if (remembered) return remembered;
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(DEVICE_COOKIE);
  } catch {
    /* storage blocked: the cookie alone */
  }
  const id = deviceIdFromCookies(document.cookie) ?? (isDeviceId(stored) ? stored : newDeviceId());
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${DEVICE_COOKIE}=${id}; Path=/; Max-Age=${60 * 60 * 24 * 400}; SameSite=Lax${secure}`;
  try {
    window.localStorage.setItem(DEVICE_COOKIE, id);
  } catch {
    /* as above */
  }
  remembered = id;
  return id;
}
