/**
 * What the Studio is told while its gallery is getting ready: the AI is still
 * reading the photos, so Guests cannot find themselves yet.
 *
 * The status comes from GET /deliverables/processing-status (read when the
 * event opens and once after an upload, never polled). The time is the
 * backend's rough estimate, deliberately on the slow side. It is shown against
 * `estimated_ready_at`, so a dialog left open does not keep promising the same
 * "about 8 min" forever: once that moment has passed it says "almost ready".
 *
 * Plain words for the Studio: no "embeddings", "regroup" or "pipeline".
 * Pure functions, so the claims can be tested.
 */
import type { GalleryProcessingStatus } from "./types";

/** True when the Studio should be told the gallery is still getting ready.
 *  Only matters with face search on: without it Guests see the gallery as it
 *  is, so there is nothing to wait for. */
export function galleryGettingReady(status: GalleryProcessingStatus | null | undefined, faceSearchOn: boolean): boolean {
  return faceSearchOn && status?.state === "processing";
}

/** "about 8 min", "about 1 hr 20 min", or null when there is no time to give
 *  (an upload still running, no estimate, or the estimate has passed). */
export function readyInLabel(status: GalleryProcessingStatus | null | undefined, nowMs: number = Date.now()): string | null {
  if (!status || status.state !== "processing" || status.uploading || !status.estimated_ready_at) return null;
  const left = Date.parse(status.estimated_ready_at) - nowMs;
  if (!Number.isFinite(left) || left <= 0) return null;
  const mins = Math.max(1, Math.ceil(left / 60_000));
  if (mins < 60) return `about ${mins} min`;
  const h = Math.floor(mins / 60);
  const m = Math.round((mins % 60) / 5) * 5;
  return m === 0 || m === 60 ? `about ${m === 60 ? h + 1 : h} hr` : `about ${h} hr ${m} min`;
}

/** The status chip beside the Live pill. */
export function processingChipLabel(status: GalleryProcessingStatus, nowMs: number = Date.now()): string {
  if (status.uploading) return "AI is reading your photos";
  const eta = readyInLabel(status, nowMs);
  return eta ? `Getting ready · ${eta}` : "Almost ready";
}

/** The chip's tooltip. */
export function processingChipHint(status: GalleryProcessingStatus, nowMs: number = Date.now()): string {
  const eta = readyInLabel(status, nowMs);
  const when = status.uploading
    ? "once your upload finishes and every photo is read"
    : eta
      ? `in ${eta}`
      : "in a few minutes";
  return `Our AI is reading your photos so every guest can find their own with a selfie. The gallery will be ready ${when}. You can keep working meanwhile. Refresh the page to see the latest.`;
}

/** The upload dialog's opening line while the gallery is getting ready. */
export function gettingReadyLine(status: GalleryProcessingStatus, nowMs: number = Date.now()): string {
  const eta = readyInLabel(status, nowMs);
  const time = eta ? `This takes ${eta}.` : "It will be ready in a few minutes.";
  return `Our AI is now reading every photo so each guest can find their own pictures with a selfie. ${time} You can close this and keep working.`;
}

/**
 * What happens for the Clients, after an upload:
 *  - none with a number: the dialog asks for one (`askForNumbers`);
 *  - the gallery's first "it's live" message is still to go: it reaches every
 *    Client and Guest by itself the moment the gallery is ready;
 *  - it went before (a later upload): new photos are announced at most once a
 *    day, at 9 AM, 3 PM or 9 PM India time (guestNotify.service.js).
 */
export function clientNotifyLine(
  status: GalleryProcessingStatus,
  { hasClientNumbers }: { hasClientNumbers: boolean },
  nowMs: number = Date.now(),
): { askForNumbers: boolean; text: string } {
  const eta = readyInLabel(status, nowMs);
  const when = eta ? ` (${eta})` : "";
  if (!hasClientNumbers) {
    return {
      askForNumbers: true,
      text: `Add your client's WhatsApp number now. We'll send them the gallery automatically as soon as it's ready${when}.`,
    };
  }
  if (!status.first_notification_sent) {
    return {
      askForNumbers: false,
      text: `Your clients will get the gallery on WhatsApp automatically as soon as it's ready${when}. Nothing for you to do.`,
    };
  }
  return {
    askForNumbers: false,
    text: "Your clients and guests will get one WhatsApp update about the new photos once they're ready. We send these at most once a day, at 9 AM, 3 PM or 9 PM.",
  };
}

/** Access & Sharing: please wait before sharing (sharing is never blocked). */
export function shareWaitWarning(status: GalleryProcessingStatus, nowMs: number = Date.now()): { title: string; body: string } {
  const eta = readyInLabel(status, nowMs);
  const wait = status.uploading
    ? "until your upload finishes and the photos are read"
    : eta
      ? eta
      : "a few more minutes";
  return {
    title: "Your gallery is still getting ready",
    body: `Our AI is reading the photos, so guests can't find their pictures with a selfie yet. Please wait ${wait} before sharing the link with your client and guests. You can still share now if you need to.`,
  };
}
