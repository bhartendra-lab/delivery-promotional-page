/**
 * Guest API layer — authenticated calls made with the per-event guest JWT.
 *
 * Distinct from `lib/api.ts` (which uses the dashboard cookie token). Every call
 * attaches the guest token for `uid`, and on a 401 it transparently refreshes
 * the token once and retries. A `GuestAuthError` means the guest must sign in
 * again (the flow falls back to Google login).
 */

import type { DownloadSessionOutcome } from "./download/session-outcome";
import { ApiError, type PresignRequest, type PresignedUpload } from "./api";
import { ensureGuestToken, refreshGuest } from "./guest-auth";
import type { ArchiveDownloadUrl, GuestMediaResponse, GuestSession } from "./types";
import type { FriendFinderBlock } from "./friend-finder/types";
import type { FaceFilterBlock, FaceFilterMedia } from "./face-filter/types";
import type { PhotoScan } from "./photo-scan";
import type { IntakeAnswer } from "./guest-intake";
import type { CollectionsBlock } from "./collections/types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

/** Thrown when there's no usable guest token and refresh can't recover one. */
export class GuestAuthError extends Error {
  constructor(message = "Guest authentication required") {
    super(message);
    this.name = "GuestAuthError";
  }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Core guest fetch: attach token, refresh-and-retry once on 401, parse JSON.
 *  Exported for `lib/friend-finder/api.ts`, which needs the same token and
 *  refresh-and-retry behaviour but lives in its own lazily-loaded chunk. */
export async function guestFetch<T>(uid: string, path: string, init: RequestInit = {}): Promise<T> {
  const token = await ensureGuestToken(uid);
  if (!token) throw new GuestAuthError();

  const run = (tok: string) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${tok}`);
    // `no-store`: the API sends a weak ETag with no Cache-Control, so the browser
    // revalidates and gets a bodyless 304 that this helper can't parse. Skip the
    // conditional cache so we always receive a full 200 body.
    return fetch(`${API_BASE}${path}`, { cache: "no-store", ...init, headers });
  };

  let res = await run(token);
  if (res.status === 401) {
    const fresh = await refreshGuest(uid);
    if (!fresh) throw new GuestAuthError();
    res = await run(fresh);
  }

  const text = await res.text();
  const body = text ? safeParse(text) : null;
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "message" in body && typeof (body as { message: unknown }).message === "string"
        ? (body as { message: string }).message
        : `Request failed: ${res.status}`;
    throw new ApiError(res.status, message, body);
  }
  return body as T;
}

/* ── session ────────────────────────────────────────────────────────────── */

/**
 * Restore the guest's session (drives returning-guest skip of login/team/scan).
 *
 * The REQUEST is deliberately unchanged: no query string, same path, same
 * method. Only the declared response type widened, because the backend now also
 * returns a `friend_finder` block on this endpoint — and returns it only while
 * its global switch is on, so the key is simply absent on every gallery until
 * then. Callers that do not know about the feature keep reading `guest` and are
 * unaffected.
 */
export function getGuestSession(uid: string, opts: { query?: string; signal?: AbortSignal } = {}) {
  // The face filter rides on this same endpoint (`include=face_filter`, built
  // in lib/face-filter/query.ts). With no options the request is exactly the
  // one above: same path, no query string, no extra init.
  return guestFetch<{
    guest: GuestSession;
    friend_finder?: FriendFinderBlock;
    face_filter?: FaceFilterBlock;
    face_filter_media?: FaceFilterMedia;
    /** Only when asked for (`include=photo_scan`). Read it with parsePhotoScan. */
    photo_scan?: PhotoScan;
    /** Present only while COLLECTIONS_ENABLED is on (lib/collections). */
    collections?: CollectionsBlock;
  }>(uid, `/deliverables/get-guest-session${opts.query ?? ""}`, opts.signal ? { signal: opts.signal } : {});
}

/**
 * Update the guest's own profile: their name, their team, and whether they
 * skipped the selfie step. The endpoint is still called update-guest-sub-type —
 * the route is kept for clients already in a Guest's browser.
 *
 * Every field is optional and independently settable: the backend only `$set`s
 * what is actually sent. `faceScanSkipped` is sent ONLY when true — the backend
 * has no un-skip, because a Guest who later scans is decided by their selfie.
 */
export function updateGuestSubType(
  uid: string,
  patch: { guestSubType?: string; name?: string; faceScanSkipped?: boolean },
) {
  return guestFetch<{ message: string }>(uid, "/deliverables/update-guest-sub-type", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...(patch.guestSubType !== undefined ? { guest_sub_type: patch.guestSubType } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.faceScanSkipped === true ? { face_scan_skipped: true } : {}),
    }),
  });
}

/** Save the intake sheet's answer, resolving to the session patch it makes.
 *  Rejects when the save fails, so the sheet can say so and stay up. Shared by
 *  both places the sheet rises (see guest-intake.ts). */
export async function saveIntake(uid: string, answer: IntakeAnswer): Promise<Partial<GuestSession>> {
  if (answer.name !== undefined || answer.team !== undefined) {
    await updateGuestSubType(uid, { name: answer.name, guestSubType: answer.team });
  }
  return {
    ...(answer.name !== undefined ? { name: answer.name } : {}),
    ...(answer.team !== undefined ? { guest_sub_type: answer.team } : {}),
  };
}

/* ── selfie / face search ───────────────────────────────────────────────── */

/**
 * Presign a single selfie upload. Reuses the event-media presign endpoint; the
 * guest token carries company_id so the backend builds the R2 key server-side.
 * A non-empty `custom_folder_id` is required by validation but isn't part of the
 * object key, so a placeholder is fine — the selfie is never registered as media.
 */
export function presignGuestUploads(uid: string, bookingId: string, files: PresignRequest[]) {
  return guestFetch<{ uploads: PresignedUpload[] }>(
    uid,
    `/deliverables/presign-uploads/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    },
  );
}

/** Validate a captured selfie against the face-search worker (returns the
 *  worker's error message on a non-2xx so the guest can retake). */
export function validateSelfie(uid: string, body: { selfie_id: string; selfie_url: string }) {
  return guestFetch<{ message: string; data: unknown }>(uid, "/deliverables/validate-selfie", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Search the gallery for the guest's face; returns the matched media_ids. The
 * backend does not persist them — the caller caches the result for the session
 * (see `setCachedMediaIds`) and re-runs this on a fresh tab / rescan.
 */
export function searchSelfie(uid: string, body: { selfie_id: string; booking_id: string }) {
  return guestFetch<{ message: string; data: string[] }>(uid, "/deliverables/search-selfie", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Record the guest's explicit consent to selfie / face processing — written to
 * the backend consent_logs audit trail (DPDP). Called the moment the guest ticks
 * the consent box and taps "Scan my face". The backend derives the principal and
 * booking from the guest token; we only send what the guest actually saw
 * (policy_version). Treat as fire-and-forget at the call site — never block the
 * scan on it.
 */
export function recordConsent(
  uid: string,
  // age_confirmed: the "I'm 18 or older" box, required by the API for v1.5/v1.6.
  body: { policy_version: string; purpose?: string; consent_method?: string; age_confirmed?: boolean },
) {
  return guestFetch<{ message: string }>(uid, "/auth/record-consent", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * DELETE /auth/guest/face-data — "Remove my face data": deletes this guest's
 * face template (unless their app account still holds it) and the photos
 * matched to them, and logs the withdrawal. Idempotent.
 */
export function removeGuestFaceData(uid: string) {
  return guestFetch<{ message: string }>(uid, "/auth/guest/face-data", { method: "DELETE" });
}

/* ── gallery media + likes + passcode ───────────────────────────────────── */

export type GuestMediaQuery = {
  /** My Photos — restrict to the guest's matched set (vs All Photos for hosts). */
  mine?: boolean;
  /** Liked view — only photos with at least one like (from anyone). */
  onlyLiked?: boolean;
  customFolderId?: string;
  skip?: number;
  limit?: number;
  /**
   * A host paging a face-filtered All Photos: the ids sent are the filter's,
   * kept inside the booking rather than the matched set. Sent ONLY by a host
   * on All Photos with a chip selected; never with `mine` or `onlyLiked`.
   */
  faceFilter?: boolean;
};

/**
 * Paginated gallery media for guests. `mine` → My Photos (matched set); without
 * it a host (passcode-unlocked) gets All Photos. The caller passes the ids its
 * last `search-selfie` returned (or a slice of them, for My People); the
 * backend keeps only those in the set IT stored at that search, restricts
 * non-host guests (and any `mine` request) to the result, and ignores the ids
 * for a host browsing All. So they can narrow a view but never widen it. POST
 * (not GET) so the array rides in the body. First page also returns
 * customFolders + counts.
 */
export function getGuestMedia(
  uid: string,
  bookingId: string,
  q: GuestMediaQuery = {},
  mediaIds: string[] = [],
) {
  const params = new URLSearchParams();
  if (q.mine) params.set("mine", "true");
  if (q.onlyLiked) params.set("only_liked", "true");
  if (q.customFolderId) params.set("custom_folder_id", q.customFolderId);
  if (q.skip != null) params.set("skip", String(q.skip));
  if (q.limit != null) params.set("limit", String(q.limit));
  const qs = params.toString();
  return guestFetch<GuestMediaResponse>(
    uid,
    `/deliverables/get-media/${encodeURIComponent(bookingId)}${qs ? `?${qs}` : ""}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Without the face filter the body is exactly what it always was.
      body: JSON.stringify(q.faceFilter ? { media_ids: mediaIds, face_filter: true } : { media_ids: mediaIds }),
    },
  );
}

/**
 * Mint download URLs for the unwatermarked archive copies of `mediaIds`.
 *
 * The ONLY way a client ever obtains an `archive_url`: `get-media` deliberately
 * does not project it, because a URL in a list response is readable from the
 * network tab by any guest and these objects are protected by nothing but an
 * unguessable key. The endpoint re-derives authorisation on every call — the
 * studio's `archive_download_access` preference, and for a non-host guest an
 * intersection with their own face-matched set — so the `archive_access` flag
 * on `get-media` is advisory UI state, never the gate.
 *
 * Ids the server declines, or that have no archive object, are silently absent
 * from the result; the caller downloads their web copy instead and reports them
 * as degraded. Capped at 500 ids per call — chunk above that.
 */
export function getArchiveDownloadUrls(uid: string, bookingId: string, mediaIds: string[]) {
  return guestFetch<{ media: ArchiveDownloadUrl[] }>(
    uid,
    `/deliverables/archive-download-urls/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_ids: mediaIds }),
    },
  ).then((res) => res.media ?? []);
}

export type DownloadSessionType = "single" | "multi_select" | "download_all";
export type { DownloadSessionOutcome };

const outcomeBody = (o: DownloadSessionOutcome | { status: "started" }) =>
  o.status === "failed"
    ? { status: o.status, failure_reason: o.failureReason, ...(o.failedMediaIds?.length ? { failed_media_ids: o.failedMediaIds } : {}) }
    : { status: o.status };

/**
 * Records a download this guest started (one `download-sessions` document on
 * the server): "single" for one photo, "multi_select" for a selection,
 * "download_all" for the whole view. A bulk download is sent as "started" and
 * finished with `finishDownloadSession`; a single photo is sent finished.
 * `mediaIds` are Media `media_id` fingerprints. Fire-and-forget at every call
 * site: a failure here must never get in the way of the download itself.
 */
export function recordDownloadSession(
  uid: string,
  bookingId: string,
  sessionType: DownloadSessionType,
  mediaIds: string[],
  outcome: DownloadSessionOutcome | { status: "started" } = { status: "started" },
) {
  return guestFetch<{ session_id: string }>(uid, `/deliverables/download-sessions/${encodeURIComponent(bookingId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_type: sessionType, media_ids: mediaIds, source: "web", ...outcomeBody(outcome) }),
  });
}

/** Browsers refuse a request that must outlive the page above 64 KB. */
const KEEPALIVE_LIMIT = 60_000;

/** The started download ended (success, or failed with a reason). Sent so that
 *  it survives the page closing where its size allows: a session never finished
 *  counts as every photo downloaded. */
export function finishDownloadSession(uid: string, bookingId: string, sessionId: string, outcome: DownloadSessionOutcome) {
  const body = JSON.stringify(outcomeBody(outcome));
  return guestFetch<{ message: string }>(
    uid,
    `/deliverables/download-sessions/${encodeURIComponent(bookingId)}/${encodeURIComponent(sessionId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: body.length < KEEPALIVE_LIMIT,
    },
  );
}

/** Like / unlike a photo. `mediaId` is the Media `media_id` field, sent in the
 *  body (the backend matches on `media_id`, not the Mongo `_id`). */
export function likePhoto(uid: string, mediaId: string) {
  return guestFetch<{ message: string }>(uid, "/deliverables/like-photo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: mediaId }),
  });
}
export function unlikePhoto(uid: string, mediaId: string) {
  return guestFetch<{ message: string }>(uid, "/deliverables/unlike-photo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_id: mediaId }),
  });
}

/** "Ask for the passcode": who would be asked — the event's first Client with
 *  a number ("host"), else the Studio — with no number in the answer. */
export function getPasscodeAsk(uid: string) {
  return guestFetch<{ target: "host" | "studio" | null }>(uid, "/deliverables/passcode-ask");
}

/** Saves who the Guest says they are (guests.claimed_relationship) and returns
 *  the WhatsApp link with the drafted message. */
export function askForPasscode(uid: string, relation: string) {
  return guestFetch<{ target: "host" | "studio"; whatsapp_url: string }>(uid, "/deliverables/passcode-ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ relation }),
  });
}

/** Verify the family passcode → unlocks All Photos (promotes the guest to host). */
export function verifyFamilyPasscode(uid: string, deliveryLandingPageId: string, passcode: string) {
  return guestFetch<{ message: string }>(uid, "/deliverables/verify-family-passcode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delivery_landing_page_id: deliveryLandingPageId, passcode }),
  });
}

// The full-gallery ZIP is now built in the browser (client-zip, streamed to disk
// via the File System Access API with a Blob fallback), so the old
// mark-zip-as-downloaded / request-zip-generation calls are gone. The backend
// endpoints remain (dormant) in case server-side zipping is re-enabled.

/* ── lounge engagement ──────────────────────────────────────────────────── */

/**
 * Record that the guest engaged with a studio CTA on the lounge — clicking the
 * "Leave a review" or "Contact us" button. The backend keys on the guest id from
 * the token, so only the clicked flag is sent. Fire-and-forget analytics: the
 * caller must never let a failure block the link's navigation.
 */
/**
 * Record that the Guest opened the Studio's required visit link.
 *
 * Load-bearing for the IntakeSheet gate, which is why it is not folded into
 * `catchGuestBehavior` (fire-and-forget analytics). Even so, the caller must
 * never make entering the gallery depend on this succeeding: it is fired
 * optimistically, retried once, and then ignored.
 *
 * `keepalive` because the request is sent from the link's own click: an in-app
 * browser (Instagram, WhatsApp) may open a `target="_blank"` link in the SAME
 * view, and a plain fetch would be cancelled as the gallery navigates away.
 */
export function recordSocialVisit(uid: string, platform: string, signal?: AbortSignal) {
  return guestFetch<{ mandatory_link_visited_at: number | null; mandatory_link_platform: string | null }>(
    uid,
    "/deliverables/record-social-visit",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform }),
      keepalive: true,
      signal,
    },
  );
}

export function catchGuestBehavior(
  uid: string,
  behavior: { review_button_clicked?: boolean; contact_button_clicked?: boolean },
) {
  return guestFetch<{ message: string }>(uid, "/deliverables/catch-guest-behavior", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(behavior),
  });
}
