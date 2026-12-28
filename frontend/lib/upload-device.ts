import { isIOSFrom, isMobileFrom } from "./download/capability.ts";

/**
 * Whether the upload screens should talk to a phone or tablet: photos first,
 * no "drop" and no "from your computer".
 *
 * The presence of `webkitdirectory` can't answer this. Phone browsers have the
 * property too: old ones ignore it, newer ones open a file manager, and
 * neither shows the photo gallery a studio is looking for. So the device picks
 * the wording and which button comes first. Choosing a folder stays available
 * as the second button wherever the browser has it.
 */
export function isTouchUploadDevice({
  ua,
  uaMobile,
  maxTouchPoints,
}: {
  ua: string;
  uaMobile?: boolean;
  maxTouchPoints: number;
}): boolean {
  // An Android tablet answers "not mobile" to Client Hints, but has no folder to drop either.
  return isIOSFrom(ua, maxTouchPoints) || /Android/i.test(ua) || isMobileFrom(ua, uaMobile);
}

/** The same answer for this browser; false on the server. */
export function onTouchUploadDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  return isTouchUploadDevice({ ua: nav.userAgent, uaMobile: nav.userAgentData?.mobile, maxTouchPoints: nav.maxTouchPoints ?? 0 });
}
