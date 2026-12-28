import type { EventsFilter } from "./event-status.ts";
import { CHANGE_REQUEST_CONFIRM_VERSION, CLIENT_EXTENSION_TERMS_VERSION, STUDIO_TERMS_REQUIRED_EVENT, STUDIO_TERMS_VERSION, type StudioTermsState } from "./legal.ts";
import type { ChangeRequest, ChangeRequestType } from "./change-request.ts";
import type { AttentionResponse, MonthStatsResponse } from "./dashboard-home.ts";
import { getToken, setToken, clearToken, getCompany, tokenIssuedAt, isSignedInFlagMissing, SESSION_REFRESH_AFTER_MS } from "./auth";
import { DEVICE_HEADER, studioDeviceId, type StudioDevice } from "./studio-device.ts";
import type { DeliveryPreferences } from "./delivery-preferences";
import type { ValidityCheckoutResponse, ValidityConfirmResponse, ValidityLinkView } from "./event-validity";
import type { GuestAccessLevel } from "./guest-access";
import type { AddPersonAccess } from "./event-clients";
import type {
  CollectionList,
  CuratorFeedPage,
  CuratorFeedQuery,
  EditorCount,
  GuestCollection,
  GuestControlRow,
  LocateResponse,
  MembershipRef,
  ReviewCollection,
  WriteResult,
} from "./collections/types";
import type { ShareLang } from "./share-message-i18n";
import type { NotificationList } from "./notifications";
import type { ReferralResolution, MyReferrals, AttachReferralResult } from "./referral";
import type { UploadVariant } from "./r2-upload/compressor";
import { UPLOAD_CACHE_CONTROL } from "./upload-cache-control";
import type {
  PlansResponse,
  PublicCoupon,
  AvailableCoupon,
  SubscriptionSnapshot,
  CouponValidation,
  CheckoutResponse,
  CancelSubscriptionResponse,
  ResumeSubscriptionResponse,
  Invoice,
  BillingProfile,
  CheckoutPreview,
  PhotoCap,
} from "./billing-types";
import type {
  ArchiveDownloadUrl,
  BookingDetail,
  BookingDetailResponse,
  BookingsListResponse,
  Company,
  CreateBookingResponse,
  AddCoupleContactsResponse,
  ClientInvites,
  GalleryProcessingStatus,
  CustomFolder,
  DeliveryLandingPageData,
  DlpUsage,
  EventClient,
  EventExpiryInput,
  EventType,
  GalleryPublishStatus,
  SocialLinks,
  GetMediaResponse,
  GetAllGuestsResponse,
  Guest,
  GuestOtpVerifyResponse,
  LoginResponse,
  QrCode,
  ReminderStatus,
  CustomDomainStatusResponse,
  CustomDomainRequestResponse,
  StyleVariant,
  TrackingType,
  UserProfile,
  SignInDetails,
  WatermarkPreset,
  WatermarkPosition,
  CompanyMutationResponse,
} from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** One express-validator failure, as shaped by the backend's `validate` middleware. */
export type ApiFieldError = { field: string; message: string };

/** Reads `body.errors` if it's shaped like the validate middleware's output — null otherwise. */
function fieldErrorsFrom(body: unknown): ApiFieldError[] | null {
  if (!body || typeof body !== "object" || !Array.isArray((body as { errors?: unknown }).errors)) return null;
  const errors = (body as { errors: unknown[] }).errors.filter(
    (e): e is ApiFieldError =>
      !!e && typeof e === "object" && typeof (e as ApiFieldError).field === "string" && typeof (e as ApiFieldError).message === "string",
  );
  return errors.length > 0 ? errors : null;
}

/** Structured per-field validation errors from an ApiError's JSON body — null if absent/not an ApiError. Lets forms eventually render per-field messages; today callers just read `.message`. */
export function getApiFieldErrors(err: unknown): ApiFieldError[] | null {
  if (!(err instanceof ApiError)) return null;
  return fieldErrorsFrom(err.body);
}

async function request<T>(
  path: string,
  init: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = true, headers, ...rest } = init;
  const finalHeaders = new Headers(headers);
  if (auth) {
    const token = getToken();
    if (token) finalHeaders.set("Authorization", `Bearer ${token}`);
  }
  // Which device this studio is on (the free first event is once per device).
  // Studio calls only: guests are never given an id.
  if (auth || path.startsWith("/auth/studio/")) {
    const device = studioDeviceId();
    if (device) finalHeaders.set(DEVICE_HEADER, device);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    // The API stamps a weak ETag on every response (Express default) but sends no
    // Cache-Control, so the browser revalidates and the server replies 304 with an
    // empty body — which this helper can't parse, leaving the UI without data.
    // `no-store` skips the conditional cache so we always get a full 200 body.
    cache: "no-store",
    ...rest,
    headers: finalHeaders,
  });

  const text = await res.text();
  const body = text ? safeParse(text) : null;

  if (!res.ok) {
    if (res.status === 401 && auth) clearToken();
    // The Studio Terms gate refused a write: the dashboard shows the blocking
    // notice wherever the call came from (StudioTermsGate listens).
    if (
      res.status === 403 &&
      typeof window !== "undefined" &&
      body &&
      typeof body === "object" &&
      (body as { code?: unknown }).code === "STUDIO_TERMS_REQUIRED"
    ) {
      window.dispatchEvent(new CustomEvent(STUDIO_TERMS_REQUIRED_EVENT));
    }
    const fieldErrors = fieldErrorsFrom(body);
    const message =
      (body && typeof body === "object" && "message" in body && typeof (body as { message: unknown }).message === "string"
        ? (body as { message: string }).message
        : null) ||
      // Backend validation failures (express-validator via validate.middleware.js)
      // carry no top-level `message`, only `errors: [{ field, message }]` — without
      // this, every one of them surfaced as the unhelpful "Request failed: 400".
      (fieldErrors ? fieldErrors.map((e) => e.message).join(" ") : null) ||
      `Request failed: ${res.status}`;
    throw new ApiError(res.status, message, body);
  }

  return body as T;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export { ApiError };

/** Machine-readable `code` from an ApiError's JSON body, e.g. "BILLING_PROFILE_INCOMPLETE" — null if absent/not an ApiError. */
export function getApiErrorCode(err: unknown): string | null {
  if (!(err instanceof ApiError) || typeof err.body !== "object" || err.body === null) return null;
  const code = (err.body as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/**
 * True for the 402 presign-uploads and create-media answer with when an event
 * has reached its photo cap. Check this BEFORE any blanket 402 handling: it is
 * not a plan-quota error and must not open the upgrade modal.
 */
export function isPhotoCapExceeded(err: unknown): boolean {
  return getApiErrorCode(err) === "PHOTO_CAP_EXCEEDED";
}

/**
 * True for the 402 presign-uploads and create-media answer with when a storage
 * plan is full. Like the photo cap, the uploader pauses on it rather than
 * failing, so check it before any blanket 402 handling.
 */
export function isStorageLimitExceeded(err: unknown): boolean {
  return getApiErrorCode(err) === "STORAGE_LIMIT_EXCEEDED";
}

/** The cap status carried by a PHOTO_CAP_EXCEEDED error, or null. */
export function getApiPhotoCap(err: unknown): PhotoCap | null {
  if (!(err instanceof ApiError) || typeof err.body !== "object" || err.body === null) return null;
  const cap = (err.body as { photo_cap?: unknown }).photo_cap;
  return isPhotoCap(cap) ? cap : null;
}

function isPhotoCap(value: unknown): value is PhotoCap {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return ["cap", "used", "remaining", "addon_size", "addon_price"].every((key) => typeof v[key] === "number");
}

export function getCompanyDetails() {
  // studio_terms: whether THIS user must still accept the Studio Terms (older APIs leave it out).
  return request<{ company: Company; studio_terms?: StudioTermsState }>("/onboarding/get-company-details");
}

/** The Studio Terms fields a sign-up verify request carries, only when ticked. */
function termsBody(terms?: { accepted: boolean }) {
  return terms?.accepted ? { terms_accepted: true, terms_version: STUDIO_TERMS_VERSION } : {};
}

/**
 * POST /onboarding/studio-terms/accept — the signed-in studio user accepts
 * the current Studio Terms (the blocking notice). Answers the new state.
 */
export function acceptStudioTerms() {
  return request<{ message: string; studio_terms: StudioTermsState }>("/onboarding/studio-terms/accept", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: STUDIO_TERMS_VERSION, method: "update_notice_web" }),
  });
}

/** PUT /onboarding/guest-message: the Studio's own invite for one language; "" goes back to the default. */
export function updateGuestMessage(lang: ShareLang, template: string) {
  return request<{ company: Company }>("/onboarding/guest-message", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lang, template }),
  });
}

export type LinkPreview = {
  event_name: string;
  studio_name: string;
  face_search_enabled: boolean;
  image: { url: string; width?: number; height?: number; type?: string } | null;
};

/** GET /deliverables/link-preview/:unique_identifier: what a shared link shows. */
export function getLinkPreview(uniqueIdentifier: string) {
  return request<{ preview: LinkPreview }>(`/deliverables/link-preview/${encodeURIComponent(uniqueIdentifier)}`, {
    auth: false,
    signal: AbortSignal.timeout(8000),
  });
}

/* ── Studio sign-in: emailed code (or Google) ──────────────────── */

/**
 * POST /auth/studio/request-otp — emails a 6-digit sign-in code. Works the same
 * for an existing studio and a brand-new email; nothing is created until the
 * code is verified. 429 (with `retryAfter`) inside the 30s resend cooldown,
 * 403 for a deactivated account.
 */
export function requestStudioOtp(email: string) {
  return request<{ message: string }>("/auth/studio/request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
    auth: false,
  });
}

/* ── Studio sign-in: WhatsApp code (the main way in) ─────────────── */

/** The `code` an API error carried, if any ("WHATSAPP_UNDELIVERABLE", "STATE_REQUIRED", ...). */
export function apiErrorCode(err: unknown): string | null {
  if (!(err instanceof ApiError) || !err.body || typeof err.body !== "object") return null;
  const code = (err.body as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/**
 * POST /auth/studio/whatsapp/request-otp — a 6-digit sign-in code on WhatsApp.
 * The same for a returning Studio and a new number; nothing is created until
 * the code checks out. Errors carry a `code`: WHATSAPP_UNDELIVERABLE (not on
 * WhatsApp), WHATSAPP_SEND_FAILED, WHATSAPP_NUMBER_AMBIGUOUS, OTP_COOLDOWN.
 */
export function requestStudioWhatsappOtp(phone: string) {
  // terms_required: a number with no studio signs UP on this code, so the OTP
  // screen shows the Studio Terms box (older APIs leave it out).
  return request<{ message: string; terms_required?: boolean }>("/auth/studio/whatsapp/request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone }),
    auth: false,
  });
}

/**
 * POST /auth/studio/whatsapp/verify-otp — signs in (creating the studio for a
 * new number). A new number must send the Studio Terms acceptance; without it
 * the right code answers 400 TERMS_NOT_ACCEPTED and stays valid for a retry.
 */
export function verifyStudioWhatsappOtp(phone: string, code: string, terms?: { accepted: boolean }) {
  return request<LoginResponse>("/auth/studio/whatsapp/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code, ...termsBody(terms) }),
    auth: false,
  });
}

/* ── studio account deletion (BE-02) ─────────────────────────────── */

export type StudioDeletionAccepted = { message: string; scope: "studio" | "user"; purge_at: number };

/** POST /auth/studio/account/deletion-code — signed in: emails a deletion code; answers the scope. */
export function requestStudioDeletionCode() {
  return request<{ message: string; scope: "studio" | "user" }>("/auth/studio/account/deletion-code", { method: "POST" });
}

/** POST /auth/studio/account/deletion — signed in: confirms with the code; 202 with the purge date. */
export function confirmStudioDeletion(code: string, source: "dashboard" | "app" = "dashboard") {
  return request<StudioDeletionAccepted>("/auth/studio/account/deletion", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, source }),
  });
}

/** POST /auth/studio/deletion-requests — the public page: answers the same for any address. */
export function requestStudioDeletionByEmail(email: string) {
  return request<{ message: string }>("/auth/studio/deletion-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
    auth: false,
  });
}

/** POST /auth/studio/deletion-requests/verify — the public page's confirm. */
export function confirmStudioDeletionByEmail(email: string, code: string) {
  return request<StudioDeletionAccepted>("/auth/studio/deletion-requests/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
    auth: false,
  });
}

/** POST /auth/studio/verify-otp — signs in (creating the studio for a new email) and returns a long-lived token. */
export function verifyStudioOtp(email: string, code: string) {
  return request<LoginResponse>("/auth/studio/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code }),
    auth: false,
  });
}

/**
 * Swaps the session token for a fresh one once it's a day old — what keeps a
 * device signed in for good: each day the dashboard is opened pushes expiry a
 * full year out (and re-issues the 400-day cookie). Best-effort; the current
 * token keeps working until then. A 401 here means the token is already dead,
 * and `request` clears it like any other 401.
 */
export async function refreshSessionIfStale(): Promise<void> {
  const token = getToken();
  if (!token) return;
  const issuedAt = tokenIssuedAt(token);
  if (issuedAt !== null && Date.now() - issuedAt < SESSION_REFRESH_AFTER_MS) {
    // Re-storing the same token also writes the website's signed-in flag.
    if (isSignedInFlagMissing()) await setToken(token);
    return;
  }
  try {
    const res = await request<{ token: string }>("/auth/studio/refresh", { method: "POST" });
    await setToken(res.token);
  } catch {
    /* best-effort — see above */
  }
}

/* ── Mandatory studio onboarding: WhatsApp OTP ─────────────────── */

/** POST /onboarding/whatsapp/request-otp — sends the first code. 429 on cooldown. */
export function requestWhatsappOtp(input: { whatsappNumber: string }) {
  // terms_required: this user has not accepted the current Studio Terms, so
  // the OTP screen shows the box.
  return request<{ message: string; terms_required?: boolean }>("/onboarding/whatsapp/request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ whatsapp_number: input.whatsappNumber }),
  });
}

/** POST /onboarding/whatsapp/resend-otp — requires request-otp to have already run for this company. */
export function resendWhatsappOtp() {
  return request<{ message: string }>("/onboarding/whatsapp/resend-otp", { method: "POST" });
}

/** The first onboarding step's answers. City is required; the state only when the city can't be placed. */
export type StudioDetailsInput = {
  studioName: string;
  city: string;
  stateCode?: string;
  acquisitionSource: string;
  acquisitionSourceOther?: string;
};

const studioDetailsBody = (input: StudioDetailsInput) => ({
  studio_name: input.studioName,
  city: input.city,
  state_code: input.stateCode || undefined,
  acquisition_source: input.acquisitionSource,
  acquisition_source_other: input.acquisitionSourceOther,
});

/**
 * POST /onboarding/whatsapp/verify-otp — signed up by email or Google: the
 * WhatsApp code with the studio's details. Saves the number as the user's,
 * the place of supply from the city, and finishes onboarding.
 * 400 STATE_REQUIRED when the city can't be placed; 409 WHATSAPP_NUMBER_IN_USE.
 */
export function verifyWhatsappOtp(input: StudioDetailsInput & { code: string; termsAccepted?: boolean }) {
  return request<CompanyMutationResponse>("/onboarding/whatsapp/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code: input.code,
      ...studioDetailsBody(input),
      ...termsBody(input.termsAccepted === undefined ? undefined : { accepted: input.termsAccepted }),
    }),
  });
}

/** POST /onboarding/studio-details — signed up by WhatsApp: the one onboarding step. */
export function saveStudioDetails(input: StudioDetailsInput) {
  return request<CompanyMutationResponse>("/onboarding/studio-details", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(studioDetailsBody(input)),
  });
}

/**
 * POST /onboarding/abandon-signup — signed up by email, but the WhatsApp
 * number already has a studio: removes the empty account just made, before
 * the Studio signs in with WhatsApp instead.
 */
export function abandonSignup() {
  return request<{ message: string }>("/onboarding/abandon-signup", { method: "POST" });
}

/* ── Post-onboarding: change WhatsApp number ───────────────────── */

/** POST /onboarding/whatsapp/change-request-otp — sends a code to a NEW number; the current one stays live until verified. */
export function requestWhatsappChangeOtp(input: { whatsappNumber: string }) {
  return request<{ message: string }>("/onboarding/whatsapp/change-request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ whatsapp_number: input.whatsappNumber }),
  });
}

/**
 * POST /onboarding/whatsapp/change-resend-otp — requires change-request-otp
 * to have already run for this company. `whatsappNumber` must match the
 * currently-pending number; the backend 409s otherwise (a second tab, or a
 * back-then-change-number, moved the pending target since this screen last
 * read it) rather than silently resending to whatever the server has on file.
 */
export function resendWhatsappChangeOtp(input: { whatsappNumber: string }) {
  return request<{ message: string }>("/onboarding/whatsapp/change-resend-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ whatsapp_number: input.whatsappNumber }),
  });
}

/** POST /onboarding/whatsapp/change-verify-otp — on success promotes the pending number and returns the updated Company. */
export function verifyWhatsappChangeOtp(input: { code: string }) {
  return request<CompanyMutationResponse>("/onboarding/whatsapp/change-verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: input.code }),
  });
}

/* ── Onboarding: Google Business step ──────────────────────────── */

/** POST /onboarding/google-business — third onboarding step; requires whatsapp_verified. */
export function saveGoogleBusiness(input: { googlePlaceId?: string; address?: string; skipped?: boolean; gmbLink?: string }) {
  return request<CompanyMutationResponse>("/onboarding/google-business", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      google_place_id: input.googlePlaceId,
      address: input.address,
      skipped: input.skipped,
      gmb_link: input.gmbLink,
    }),
  });
}

/** POST /onboarding/welcome-dialog-seen — idempotent one-shot ack for the post-onboarding welcome dialog. */
export function markWelcomeDialogSeen() {
  return request<CompanyMutationResponse>("/onboarding/welcome-dialog-seen", { method: "POST" });
}

/* ── Studio Identity: verified business email ──────────────────── */

/** POST /onboarding/business-email/request-otp — sends the first code. 429 on cooldown. */
export function requestBusinessEmailOtp(input: { businessEmail: string }) {
  return request<{ message: string }>("/onboarding/business-email/request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ business_email: input.businessEmail }),
  });
}

/**
 * POST /onboarding/business-email/resend-otp — requires request-otp to have
 * already run for this company. `businessEmail` must match the
 * currently-pending address; the backend 409s otherwise, for the same
 * stale-target reason documented on resendWhatsappChangeOtp above.
 */
export function resendBusinessEmailOtp(input: { businessEmail: string }) {
  return request<{ message: string }>("/onboarding/business-email/resend-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ business_email: input.businessEmail }),
  });
}

/** POST /onboarding/business-email/verify-otp — on success promotes the pending address and returns the updated Company. */
export function verifyBusinessEmailOtp(input: { code: string }) {
  return request<CompanyMutationResponse>("/onboarding/business-email/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: input.code }),
  });
}

/* ── Dashboard reminders ───────────────────────────────────────── */

/** The one-shot dashboard prompts, all driven by the same status/dismiss pair. */
export type ReminderName = "watermark" | "branding" | "custom_domain";

/** GET /onboarding/reminder-status — computes every checkpoint server-side. */
export function getReminderStatus() {
  return request<ReminderStatus>("/onboarding/reminder-status");
}

/** POST /onboarding/dismiss-reminder — idempotent; returns the recomputed status so the caller can replace its state from one response. */
export function dismissReminder(reminder: ReminderName) {
  return request<{ message: string; status: ReminderStatus }>("/onboarding/dismiss-reminder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reminder }),
  });
}

/* ── Custom gallery domain ─────────────────────────────────────────────
 *
 * Every route here 404s while the backend's CUSTOM_DOMAINS_ENABLED kill switch
 * is off, which is deliberate: the feature should look absent, not forbidden.
 * Callers surface that as "not available" rather than an error.
 */

/**
 * GET /onboarding/custom-domain/status — read-only and cheap (no Cloudflare
 * call), which is what makes it safe for the Settings tab to poll while a
 * domain is pending. `allowed: false` is the Free-plan answer and is NOT an
 * error — the tab renders its locked state from it.
 */
export function getCustomDomainStatus() {
  return request<CustomDomainStatusResponse>("/onboarding/custom-domain/status");
}

/**
 * POST /onboarding/custom-domain/request — claim a hostname and order its
 * certificate. Returns the CNAME record the studio now has to create. 402 on
 * the Free plan, 409 when another studio already claimed the hostname.
 */
export function requestCustomDomain(hostname: string) {
  return request<CustomDomainRequestResponse>("/onboarding/custom-domain/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hostname }),
  });
}

/**
 * POST /onboarding/custom-domain/recheck — ask Cloudflare where the hostname
 * actually is now. Rate-limited (20 per 10 min): a 429 carries `retryAfter`,
 * which the UI turns into a countdown rather than an error.
 */
export function recheckCustomDomain() {
  return request<CustomDomainStatusResponse>("/onboarding/custom-domain/recheck", {
    method: "POST",
  });
}

/** DELETE /onboarding/custom-domain — disconnect and stop billing for it. Idempotent. */
export function removeCustomDomain() {
  return request<{ message: string; status: "none" }>("/onboarding/custom-domain", {
    method: "DELETE",
  });
}

export type CompanyUpdateInput = {
  name?: string;
  address?: string;
  website?: string;
  gmb_link?: string;
  social_links?: SocialLinks;
  google_place_id?: string;
  /** A platform key, or "" to clear the required visit — `null` does not
   *  survive FormData. The server also clears it whenever that platform's
   *  link is empty. */
  mandatory_visit_platform?: keyof SocialLinks | "";
  /** Sent as the string "true"/"false"; the server parses it explicitly. */
  google_review_enabled?: boolean;
  logo?: File | null;
  logo_light?: File | null;
};

export function updateCompanyDetails(input: CompanyUpdateInput) {
  const fd = new FormData();
  if (input.name !== undefined) fd.append("name", input.name);
  if (input.address !== undefined) fd.append("address", input.address);
  if (input.website !== undefined) fd.append("website", input.website);
  if (input.gmb_link !== undefined) fd.append("gmb_link", input.gmb_link);
  if (input.social_links !== undefined) fd.append("social_links", JSON.stringify(input.social_links));
  if (input.google_place_id !== undefined) fd.append("google_place_id", input.google_place_id);
  if (input.mandatory_visit_platform !== undefined) fd.append("mandatory_visit_platform", input.mandatory_visit_platform);
  if (input.google_review_enabled !== undefined) fd.append("google_review_enabled", String(input.google_review_enabled));
  if (input.logo) fd.append("logo", input.logo);
  if (input.logo_light) fd.append("logo_light", input.logo_light);
  return request<{ company: Company }>("/onboarding/update-company-details", {
    method: "PUT",
    body: fd,
  });
}

/* ── personal profile (account holder) ─────────────────────────── */

export function getUserProfile() {
  return request<{ user: UserProfile; sign_in?: SignInDetails }>("/onboarding/get-user-details");
}

export type UserProfileUpdateInput = {
  first_name?: string;
  last_name?: string;
  personal_contact?: string;
};

export function updateUserProfile(input: UserProfileUpdateInput) {
  return request<{ user: UserProfile }>("/onboarding/update-user-details", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/* ── watermark presets ─────────────────────────────────────────── */

export type WatermarkPresetInput = {
  image?: File | null;
  name?: string;
  opacity?: number;
  position?: WatermarkPosition;
  size?: number;
  is_default?: boolean;
};

function watermarkFormData(input: WatermarkPresetInput): FormData {
  const fd = new FormData();
  if (input.image) fd.append("image", input.image);
  if (input.name !== undefined) fd.append("name", input.name);
  if (input.opacity !== undefined) fd.append("opacity", String(input.opacity));
  if (input.position !== undefined) fd.append("position", input.position);
  if (input.size !== undefined) fd.append("size", String(input.size));
  if (input.is_default !== undefined) fd.append("is_default", String(input.is_default));
  return fd;
}

export function getWatermarkPresets() {
  return request<{ presets: WatermarkPreset[] }>("/deliverables/get-watermark-presets");
}

export function createWatermarkPreset(input: WatermarkPresetInput) {
  return request<{ preset: WatermarkPreset }>("/deliverables/create-watermark-preset", {
    method: "POST",
    body: watermarkFormData(input),
  });
}

export function updateWatermarkPreset(id: string, input: WatermarkPresetInput) {
  return request<{ preset: WatermarkPreset }>(
    `/deliverables/update-watermark-preset/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: watermarkFormData(input),
    },
  );
}

export function deleteWatermarkPreset(id: string) {
  return request<{ message: string }>(
    `/deliverables/delete-watermark-preset/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    },
  );
}

/* ── Reusable QR ───────────────────────────────────────────────── */

/**
 * POST /deliverables/generate-qr — server composites a styled, gradient,
 * logo-overlaid PNG for the picked hex and uploads it to public R2. Can take a
 * couple of seconds. 400s (with a message) when the plan's QR limit is reached.
 */
/** What sits in the middle of a new QR: the studio's logo (the default), nothing, or another image. */
export type QrCenter = { kind: "logo" } | { kind: "none" } | { kind: "custom"; image: File };

export function generateQrCode(colorCode: string, center: QrCenter = { kind: "logo" }) {
  if (center.kind === "custom") {
    const fd = new FormData();
    fd.append("color_code", colorCode);
    fd.append("center", "custom");
    fd.append("center_image", center.image);
    return request<{ qr: QrCode }>("/deliverables/generate-qr", { method: "POST", body: fd });
  }
  return request<{ qr: QrCode }>("/deliverables/generate-qr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ color_code: colorCode, center: center.kind }),
  });
}

/**
 * GET /deliverables/get-all-qr-codes — every QR for the studio, newest-first,
 * each with a flattened `assigned_event` (or null). `qr_limit` is the plan cap
 * (null = no cap on record); drives the "X of Y used" hint.
 */
export function getAllQrCodes() {
  return request<{ qrs: QrCode[]; qr_limit: number | null }>("/deliverables/get-all-qr-codes");
}

/**
 * POST /deliverables/assign-qr — link a QR to a live event's delivery landing
 * page. Both the QR and the event must belong to the caller's studio (else 404).
 * Also 409s if the event is already linked to a different QR.
 */
export function linkQr(qrUniqueId: string, bookingId: string, opts: { replace?: boolean } = {}) {
  return request<{ qr: QrCode }>("/deliverables/assign-qr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // `replace` frees the QR this event holds now instead of 409ing.
    body: JSON.stringify({ qr_unique_id: qrUniqueId, booking_id: bookingId, ...(opts.replace ? { replace: true } : {}) }),
  });
}

/**
 * POST /deliverables/unassign-qr — clears a QR's event link without deleting
 * the QR itself or touching the event/DLP it pointed at.
 */
export function unlinkQr(qrUniqueId: string) {
  return request<{ qr: QrCode }>("/deliverables/unassign-qr", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ qr_unique_id: qrUniqueId }),
  });
}

/**
 * DELETE /deliverables/delete-qr/:unique_id — removes the QR doc + its R2 image.
 * Does NOT touch the event it pointed at. A printed copy stops working once gone.
 */
export function deleteQr(uniqueId: string) {
  return request<{ message: string }>(`/deliverables/delete-qr/${encodeURIComponent(uniqueId)}`, {
    method: "DELETE",
  });
}

/* ── Billing ────────────────────────────────────────────────────── */

/** GET /billing/plans — public, no auth. Every active DH Service including Free. */
export function getBillingPlans() {
  return request<PlansResponse>("/billing/plans", { auth: false });
}

/** GET /billing/coupons/public — public, no auth. Empty array is normal. */
export function getPublicCoupons() {
  return request<{ coupons: PublicCoupon[] }>("/billing/coupons/public", { auth: false });
}

/**
 * GET /billing/subscription — auth + (admin or billing_user). Callers should
 * catch ApiError and check `.status`: 404 means no subscription on record
 * (not an error state — render accordingly); 403 means the caller isn't
 * admin/billing_user (hide billing UI silently, don't show an error).
 */
export function getSubscription() {
  return request<SubscriptionSnapshot>("/billing/subscription");
}

/** GET /billing/coupons/available — the coupons this studio can use on this plan right now. */
export function getAvailableCoupons(input: { service_id: string; quantity?: number }) {
  const params = new URLSearchParams({ service_id: input.service_id, quantity: String(input.quantity ?? 1) });
  return request<{ coupons: AvailableCoupon[] }>(`/billing/coupons/available?${params.toString()}`);
}

/* ── Referrals ──────────────────────────────────────────────────── */

/** GET /referrals/resolve/:code — public. An unknown code is `{ valid: false }`, never an error. */
export function resolveReferral(code: string) {
  return request<ReferralResolution>(`/referrals/resolve/${encodeURIComponent(code)}`, { auth: false });
}

/** GET /referrals/me — any member. */
export function getMyReferrals() {
  return request<MyReferrals>("/referrals/me");
}

/**
 * POST /referrals/attach — the studio admin, during onboarding. A refusal is
 * an ApiError whose message is the sentence to show; 409 means the studio
 * already has a referral (treat it as done).
 */
export function attachReferral(input: { code: string; source: "link" | "manual" }) {
  return request<AttachReferralResult>("/referrals/attach", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** POST /billing/coupons/validate. Both outcomes are HTTP 200 — branch on `valid`, never on status. */
export function validateCoupon(input: { coupon_code: string; service_id: string; quantity?: number }) {
  return request<CouponValidation>("/billing/coupons/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/**
 * POST /billing/checkout — the six-branch discriminated union (see
 * billing-types.ts#CheckoutResponse). 400/402/409 messages are backend
 * copy meant to be shown to the user verbatim via ApiError.message.
 */
export type CheckoutInput = {
  service_id: string;
  quantity?: number;
  coupon_code?: string;
  /**
   * Extra photo capacity for one event: send both or neither. `service_id` is
   * then the Event-based plan, and quantity / coupon_code do not apply.
   */
  booking_id?: string;
  photo_cap_blocks?: number;
  /**
   * A longer validity for one pay per event event: `booking_id` with this and
   * WITHOUT `photo_cap_blocks` (the two are different purchases; `booking_id`
   * must come with exactly one of them). One of the periods the event's
   * `validity_options` lists.
   */
  validity_months?: number;
  /**
   * Checkout only. The studio has read the preview's `storage_data_warning`
   * (an event purchase that leaves a lapsed storage plan deletes that plan's
   * galleries). Without it such a purchase is refused with 409
   * { code: "STORAGE_CLEAR_UNCONFIRMED" }.
   */
  confirm_storage_clear?: boolean;
};

export function checkout(input: CheckoutInput) {
  return request<CheckoutResponse>("/billing/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/** POST /billing/subscription/cancel — turns auto-renew off; access continues to period end. */
export function cancelSubscription() {
  return request<CancelSubscriptionResponse>("/billing/subscription/cancel", { method: "POST" });
}

/**
 * POST /billing/subscription/resume — re-arms auto-renew on a cancelled
 * subscription via a fresh deferred mandate. Charges nothing now; the
 * customer completes a mandate-authorisation handshake (short_url /
 * Razorpay Checkout on subscription_id), then poll GET /billing/subscription
 * until `cancel_at_period_end === false`.
 */
export function resumeSubscription() {
  return request<ResumeSubscriptionResponse>("/billing/subscription/resume", { method: "POST" });
}

/** GET /billing/invoices */
export function listInvoices() {
  return request<{ invoices: Invoice[] }>("/billing/invoices");
}

/** GET /billing/profile — auth + (admin or billing_user). Nulls until a company has saved one. */
export function getBillingProfile() {
  return request<{ billing: BillingProfile }>("/billing/profile");
}

export type BillingProfileInput = {
  /** Left out (checkout), the saved one stays; invoices fall back to the studio's name. */
  legal_name?: string;
  gstin?: string;
  /** Left out (checkout), the saved one stays. */
  billing_address?: string;
  place_of_supply_state: string;
};

/** PUT /billing/profile — 422 { code: "GSTIN_STATE_MISMATCH" } if gstin's prefix doesn't match the chosen state. */
export function updateBillingProfile(input: BillingProfileInput) {
  return request<{ billing: BillingProfile }>("/billing/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/**
 * POST /billing/checkout/preview — same body as checkout(), read-only. 422
 * { code: "BILLING_PROFILE_INCOMPLETE" } until the company has a saved
 * billing profile (see getBillingProfile/updateBillingProfile above).
 */
export function previewCheckout(input: Omit<CheckoutInput, "confirm_storage_clear">) {
  return request<CheckoutPreview>("/billing/checkout/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/**
 * GET /billing/invoices/:id — `pdf_url` is a short-lived presigned R2 URL.
 * Fetch fresh on click, open it, and throw it away — never cache or store it.
 */
export function getInvoice(id: string) {
  return request<{ invoice: Invoice; pdf_url: string }>(`/billing/invoices/${encodeURIComponent(id)}`);
}

export function getDlpUsage() {
  return request<DlpUsage>("/deliverables/get-dlp-usage");
}

/* ── A Client's validity extension link (public, no account) ───────
 *
 * The page at /memory-lane/<token>. A Client has no sign-in: the token in the URL
 * is all the authority there is, so none of these send an Authorization
 * header (`auth: false`), exactly like the public gallery read.
 */

const validityLinkPath = (token: string) => `/billing/validity/${encodeURIComponent(token)}`;

/** GET /billing/validity/:token — 404 { message: "This link is not valid." } for any bad token. */
export function getValidityLink(token: string) {
  return request<ValidityLinkView>(validityLinkPath(token), { auth: false });
}

/**
 * POST /billing/validity/:token/checkout — opens a Razorpay order.
 * 400 with `errors: [{ field, message }]` for a bad email or state;
 * 409 { code: "EXTENSION_IN_PROGRESS" } while someone else is paying for the
 * same event; 409 { code: "EVENT_EXPIRED" } once the event has closed.
 */
/**
 * POST /billing/validity/:token/checkout — opens the Client's order. The
 * Gallery Extension Terms box must be ticked: without it the API answers a
 * field error on `terms_accepted` with code EXTENSION_TERMS_REQUIRED.
 */
export function startValidityCheckout(
  token: string,
  input: { months: number; email: string; state_code: string; terms_accepted: boolean; terms_version?: string },
) {
  return request<ValidityCheckoutResponse>(`${validityLinkPath(token)}/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, terms_version: input.terms_version ?? CLIENT_EXTENSION_TERMS_VERSION }),
    auth: false,
  });
}

/**
 * POST /billing/validity/:token/confirm — "did my payment land?". Safe to call
 * repeatedly: the server settles the payment itself if its webhook is late.
 */
export function confirmValidityPayment(token: string, orderRef: string) {
  return request<ValidityConfirmResponse>(`${validityLinkPath(token)}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order_ref: orderRef }),
    auth: false,
  });
}

/**
 * The address of the Client's own invoice PDF for one order. Not a fetch: the
 * API answers it with a redirect to a short-lived download link, so it is used
 * as a plain link the browser follows.
 */
export function validityReceiptUrl(token: string, orderRef: string): string {
  return `${API_BASE}${validityLinkPath(token)}/receipt?order=${encodeURIComponent(orderRef)}`;
}

/* ── Bookings / events ─────────────────────────────────────────── */

/**
 * Service slug for the bookings endpoints. The backend requires one of
 * "CRM" | "DH"; this app is the Delivery Hub, so we always send "DH".
 */
export const BOOKING_SERVICE = "DH";

/**
 * GET /bookings/get-all-bookings?page=&limit=&search=&service=&view=&sort=
 *
 * `view` is the Events page's filter (all, active, deactivated, archived) and
 * `sort` its order (created_desc, created_asc, date_desc, date_asc); the response
 * carries `counts` for the four filters. `status` is the older parameter, kept
 * working for anything that still sends it (it is ignored when `view` is set).
 */
export function getAllBookings(params: {
  page?: number;
  limit?: number;
  search?: string;
  status?: GalleryPublishStatus | "all";
  view?: EventsFilter;
  sort?: string;
}) {
  const sp = new URLSearchParams();
  if (params.page) sp.set("page", String(params.page));
  if (params.limit) sp.set("limit", String(params.limit));
  if (params.search) sp.set("search", params.search);
  if (params.status) sp.set("status", params.status);
  if (params.view) sp.set("view", params.view);
  if (params.sort) sp.set("sort", params.sort);
  sp.set("service", BOOKING_SERVICE);
  return request<BookingsListResponse>(
    `/bookings/get-all-bookings?${sp.toString()}`,
  );
}

/** GET /bookings/dashboard-attention: the Dashboard's "Needs attention" rows (expiring, deactivated, missing numbers, empty events, open change requests). */
export function getDashboardAttention() {
  return request<AttentionResponse>("/bookings/dashboard-attention");
}

/** POST /bookings/dashboard-attention/:booking_id/dismiss: close one Needs attention row for this event, for good. */
export function dismissDashboardAttention(bookingId: string, key: string) {
  return request<{ booking_id: string; key: string }>(`/bookings/dashboard-attention/${encodeURIComponent(bookingId)}/dismiss`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
  });
}

/** GET /bookings/dashboard-stats: this month against last (gallery views, new guest contacts, free WhatsApp messages, review taps). */
export function getDashboardStats() {
  return request<MonthStatsResponse>("/bookings/dashboard-stats");
}

/**
 * POST /bookings/archive-booking/:booking_id — sets status → "archived",
 * records `gallery_archived_at`, and deactivates the gallery in one write.
 * Bodyless (booking_id is a path param), matching the deleteMedia wiring.
 */
export function archiveBooking(bookingId: string) {
  return request<{ message: string }>(
    `/bookings/archive-booking/${encodeURIComponent(bookingId)}`,
    { method: "POST" },
  );
}

/**
 * POST /bookings/restore-booking/:booking_id — brings an archived booking back
 * to "published" + active. 404s server-side on an already-expired booking
 * (there is no restore path back from expired), so never present Restore on an
 * expired card/overlay.
 */
export function restoreBooking(bookingId: string) {
  // `expiry_reset` is true when the event's own expiry had already passed, in
  // which case the backend set it back to Never (otherwise the next nightly
  // run would archive the event again). The caller tells the Studio.
  return request<{ message: string; expiry_reset?: boolean }>(
    `/bookings/restore-booking/${encodeURIComponent(bookingId)}`,
    { method: "POST" },
  );
}

/**
 * DELETE /bookings/clear-booking-data/:booking_id — tears down all R2 media +
 * face embeddings (the cover photo is deliberately spared) and sets status →
 * "expired". Irreversible; gate it behind the typed-"delete" confirm.
 */
export function clearBookingData(bookingId: string) {
  return request<{ message: string }>(
    `/bookings/clear-booking-data/${encodeURIComponent(bookingId)}`,
    { method: "DELETE" },
  );
}

/**
 * POST /bookings/recalculate-studio-storage — re-walks R2 for every non-expired
 * booking on the company's active subscription and writes the fresh total to
 * Subscription.storage_used. Expensive (R2 listing), so only call it at
 * well-defined storage-changing moments (clear data; upload paused/cancelled/
 * completed) — never on a timer or poll.
 */
export function recalculateStudioStorage() {
  return request<{ usedStorage: number; message: string }>(
    "/bookings/recalculate-studio-storage",
    { method: "POST" },
  );
}

/** GET /bookings/get-booking-by-id/:booking_id/:service */
export function getBookingById(bookingId: string, service: string = BOOKING_SERVICE) {
  return request<BookingDetailResponse>(
    `/bookings/get-booking-by-id/${encodeURIComponent(bookingId)}/${encodeURIComponent(service)}`,
  );
}

/**
 * PUT /bookings/update-booking/:booking_id
 *
 * The backend updates the event row with `start_date: Number(event_date)`
 * unconditionally, so callers that touch the landing-page fields (cover /
 * gallery design) must also pass the *current* `event_type` and `event_date`
 * to avoid clobbering them — see `EventWorkspace`'s `persistBooking` helper.
 */
export type UpdateBookingInput = {
  event_name?: string;
  event_type?: EventType | string;
  /** Numeric epoch (ms). */
  event_date?: number;
  background_image?: string;
  /** Cover focal point as CSS object-position, e.g. "50% 35%". */
  background_position?: string;
  custom_message?: string;
  style_variant?: StyleVariant | string;
  include_company_branding?: boolean;
  /**
   * Guest teams / sub-types. Persisted onto the delivery-landing-page (the API
   * name is misleading). `[]` clears them — it used to be silently dropped,
   * which is why deleting the last team never stuck. The backend trims,
   * de-duplicates case-insensitively and caps the list (6 teams, 40 characters
   * each), so send what the Studio typed.
   */
  guest_types?: string[];
  /**
   * Event-scoped guest delivery preferences. Always sent as the WHOLE object
   * (never flattened booleans) — the backend merges it key-by-key, so a future
   * preference needs no change here or on the endpoint.
   */
  delivery_preferences?: Partial<DeliveryPreferences>;
  /**
   * The Studio's expiry for a storage plan event. Send it ONLY when the Studio
   * changed it: absent leaves the stored value alone, and a preset sent again
   * would restart its count from today. Ignored by the backend on a pay per
   * event event.
   */
  event_expiry?: EventExpiryInput;
};

/**
 * The `code` of a refused `update-booking`, when the refusal was one of the
 * per-plan edit locks (HTTP 409): the event name on a pay per event event, or
 * its cover once one is set. Null for every other error.
 */
export function editLockCodeOf(err: unknown): "name_locked" | "cover_locked" | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const code = (err.body as { code?: unknown } | null)?.code;
  return code === "name_locked" || code === "cover_locked" ? code : null;
}

export function updateBooking(bookingId: string, body: UpdateBookingInput) {
  return request<{ booking: BookingDetail }>(
    `/bookings/update-booking/${encodeURIComponent(bookingId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

export function createBooking(body: {
  event_type: EventType | string;
  /**
   * Required for every type except a couple type created with a Bride and a
   * Groom: the backend names that event from their first names and ignores
   * whatever is sent here.
   */
  event_name?: string;
  /** Optional numeric epoch (ms). Omit the field entirely when unset. */
  event_date?: number;
  /**
   * The people the event is for. Phones as bare 10 digits. Everyone given a
   * number becomes a Client the moment the event exists, whether or not they
   * are messaged.
   */
  clients?: EventClient[];
  /** Storage plans only; the backend ignores it on every other plan. */
  event_expiry?: EventExpiryInput;
  /** Whether the people with a number are sent the gallery link on WhatsApp. */
  notify_clients?: boolean;
  // The plan is NOT sent: the backend stamps the booking with whatever plan
  // the company is actually on, and has ignored a client-supplied one since
  // the cap could be dodged by naming a different plan.
}) {
  // Always create under the Delivery Hub service so the booking's
  // creation_source matches the "DH" filter used by getAllBookings/getBookingById.
  return request<CreateBookingResponse>("/bookings/create-booking", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, service: BOOKING_SERVICE }),
  });
}

/**
 * Give a couple event's Bride and/or Groom the WhatsApp number event setup was
 * left without. Each becomes a Client Guest (or the Guest who already signed
 * in with that number does), exactly as at setup; `notify_clients` decides
 * only whether they are sent the gallery link. Phones as bare 10 digits.
 * `name` is used only when the event has no name on record for that role.
 * 400/409 carry a sentence for the Studio.
 */
export function addCoupleContacts(
  bookingId: string,
  body: { contacts: Array<{ role: "bride" | "groom"; name?: string; phone: string }>; notify_clients: boolean },
) {
  return request<AddCoupleContactsResponse>(`/bookings/add-couple-contacts/${encodeURIComponent(bookingId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * POST /bookings/add-event-clients/:booking_id — Clients with WhatsApp numbers
 * added after setup, on any event type (the couple themselves use
 * addCoupleContacts). Same answer shape: the updated people record and what
 * became of the invitations ("after_processing" while photos are being read).
 */
export function addEventClients(
  bookingId: string,
  body: { contacts: Array<{ name: string; phone: string }>; notify_clients: boolean },
) {
  return request<AddCoupleContactsResponse>(`/bookings/add-event-clients/${encodeURIComponent(bookingId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * POST /bookings/add-event-guest/:booking_id — one person the Studio adds from
 * Access & Sharing, at the level it picks ("client" takes add-event-clients'
 * path). `invite` is what became of their WhatsApp invitation, the same shape
 * as client_invites.
 */
export function addEventGuest(
  bookingId: string,
  body: { name: string; phone: string; access: AddPersonAccess; notify_guest: boolean },
) {
  return request<{ message: string; guest_id: string | null; invite?: ClientInvites }>(
    `/bookings/add-event-guest/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/** GET /deliverables/processing-status/:booking_id — read once, never polled. */
export function getProcessingStatus(bookingId: string) {
  return request<GalleryProcessingStatus>(`/deliverables/processing-status/${encodeURIComponent(bookingId)}`);
}

export function createCustomFolder(bookingId: string, name: string) {
  return request<{ message: string; custom_folder_id: string }>(
    `/deliverables/create-custom-folder/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  );
}

/**
 * Partial update — only the fields present in `updates` are sent, so a
 * visibility-only toggle (the kebab's "Make public" / "Remove from
 * Highlights") never touches `name` and vice versa.
 */
export function updateCustomFolder(
  customFolderId: string,
  updates: { name?: string; visibility?: "private" | "public" },
) {
  return request<{ message: string; customFolder: CustomFolder }>(
    `/deliverables/update-custom-folder/${encodeURIComponent(customFolderId)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    },
  );
}

/**
 * The backend refuses to delete a non-empty folder — it responds 400 with
 * `{ message: "Folder is not empty", mediaCount }` (caught via `ApiError.body`
 * by the caller) instead of deleting anything.
 */
export function deleteCustomFolder(customFolderId: string) {
  return request<{ message: string }>(
    `/deliverables/delete-custom-folder/${encodeURIComponent(customFolderId)}`,
    { method: "DELETE" },
  );
}

/** `folderIds` is the full ordered list — each folder's `order` becomes its index. */
export function reorderCustomFolders(bookingId: string, folderIds: string[]) {
  return request<{ message: string }>(
    `/deliverables/reorder-custom-folders/${encodeURIComponent(bookingId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder_ids: folderIds }),
    },
  );
}

/**
 * Batch metadata save. Backend persists ALL media for the event in one call.
 * On failure, the caller (engine) keeps the in-memory results and offers a
 * retry — the IndexedDB-backed state means a crash/refresh doesn't lose them.
 */
export type MediaMetadataItem = {
  url: string;
  type: "image" | "video";
  custom_folder_id: string;
  media_id: string;
  /** Original client-side filename (raw file.name). Persisted so "Locate Original
   *  Images" can read the clean name without parsing it back out of media_id. */
  filename?: string;
  /** Decoded pixel dimensions of the compressed photo, when the browser could
   *  determine them. Powers the guest gallery's aspect-ratio-reserved tiles. */
  width?: number;
  height?: number;
  /** Compressed blob size in bytes. Feeds the backend's storage metering. */
  size?: number;
  /** When the photo was TAKEN, ISO 8601. EXIF where the source had a usable
   *  date, otherwise the file's own timestamp. This is what the guest gallery
   *  orders by, so a photo without it sorts before everything else until the
   *  backfill fills it in. Absent only from an uploader that predates it. */
  captured_at?: string;
  /** Which of the two `captured_at` came from. The backend adds a third value
   *  of its own, "upload_time", for rows that arrive without either. */
  captured_at_source?: "exif" | "file_time";
  /** Public URL and byte size of the 480px gallery-grid derivative. Both absent
   *  for videos and whenever the client's thumbnail step failed. */
  thumbnail_url?: string;
  thumbnail_size?: number;
  /** Archive copy, on a 4K or Original run. All absent on a "2560" run
   *  and whenever the archive upload failed — the photo is delivered either
   *  way, so their absence means "no archive object exists". */
  archive_variant?: "4096" | "original";
  archive_url?: string;
  archive_size?: number;
  archive_checksum?: string;
  /** SES-01: the upload session (one run) this photo belongs to. */
  upload_session_id?: string;
  /** SES-01: the camera that took it, from its EXIF; the backend derives the
   *  studio's device from this. */
  camera?: { make: string; model: string; serial?: string };
};
/**
 * Persist a batch of media. When new media is uploaded to an already-published
 * gallery, pass `media_out_of_sync: true` + `unsynced_media_count` (the size of
 * this chunk) — the backend increments the booking's unsynced count and flags it
 * so the workspace can prompt a Republish on return.
 */
/**
 * Live storage figure returned by create-media for storage-based plans. Absent
 * for count-based plans, and whenever the backend's meter update failed — the
 * uploader treats an absent value as "no new information" and keeps running on
 * its last known figure rather than guessing.
 */
export type StorageMeter = {
  /** GB consumed across the company's non-expired storage-plan bookings. */
  used: number;
  /** GB cap, or null when the subscription is malformed/absent. */
  limit: number | null;
  /** max(0, limit - used) in GB, or null when limit is null. */
  remaining: number | null;
  service_type: string | null;
};

export function createMediaBatch(
  bookingId: string,
  media_metadata: MediaMetadataItem[],
  outOfSync?: { media_out_of_sync: boolean; unsynced_media_count: number },
  /** Hold these rows back from booting a GPU pump — see EMBED_DEFER_THRESHOLD. */
  deferEmbedding?: boolean,
  /** The run's own estimate of when it finishes (uploadEtaReport): the backend
   *  starts the GPU embedding pump a few minutes before it runs out. */
  eta?: { etaSeconds: number; remainingPhotos: number } | null,
) {
  // `photo_cap` rides along the same way `storage` does: the live cap status of
  // a pay-per-event event after this chunk, absent for an uncapped event. A
  // chunk that would cross the cap is refused whole with 402
  // { code: "PHOTO_CAP_EXCEEDED", photo_cap } — see isPhotoCapExceeded.
  return request<{ message: string; storage?: StorageMeter; photo_cap?: PhotoCap }>(
    `/deliverables/create-media/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        media_metadata,
        ...(outOfSync ?? {}),
        ...(deferEmbedding ? { defer_embedding: true } : {}),
        ...(eta ? { upload_eta_seconds: eta.etaSeconds, upload_remaining_photos: eta.remainingPhotos } : {}),
      }),
    },
  );
}

/** Request a batch of presigned PUT URLs for direct browser → R2 upload. */
// TODO(backend): remove custom_folder_id from R2 key path. We still send
// custom_folder_id below because the backend uses it for DB association
// (Media.custom_folder_ids), but it must no longer be a segment of the R2
// object key — the storage path should be
// vyavasth/companies/{company_id}/event-media/{booking_id}/{media_id}.jpeg
export type PresignRequest = {
  filename: string;
  content_type?: string;
  custom_folder_id?: string;
  /** Ask for a SECOND presigned PUT, for the 480px gallery-grid derivative,
   *  returned on the same response entry. Opt-in: guest selfies reuse this
   *  endpoint and must never get one. */
  with_thumbnail?: boolean;
  /** The run's quality tier. Omitted means "2560". "4096" additionally signs a
   *  single PUT to B2 for the archive copy; "original" signs none here and uses
   *  the multipart endpoints below instead. "original" is gated server-side:
   *  402 without a storage plan, and on any pay per event event. On a pay per
   *  event event a "4096" photo uses more of the event's upload limit. */
  variant?: UploadVariant;
  /** A guest selfie's opt-out of caching. The backend honours it for guests
   *  only, and then answers with the header to send in `cache_control`. */
  no_store?: boolean;
};
export type PresignedUpload = {
  key: string;
  presigned_url: string;
  public_url: string;
  content_type: string;
  filename: string;
  custom_folder_id: string;
  /** Present only when the request set `no_store` and the backend honoured it:
   *  the Cache-Control to send on the PUT. Absent means the default. */
  cache_control?: string;
  /** Present only when the request set `with_thumbnail`. Always image/jpeg. */
  thumb_key?: string;
  thumb_presigned_url?: string;
  thumb_public_url?: string;
  /** Present only for `variant: "4096"` — a single PUT straight to B2.
   *  `archive_public_url` is the Cloudflare-proxied host, never a raw B2 one. */
  archive_key?: string;
  archive_presigned_url?: string;
  archive_public_url?: string;
  /** The EXACT headers `archive_presigned_url` was signed with. They must be
   *  echoed back verbatim on the PUT or B2 answers SignatureDoesNotMatch — and
   *  they cannot be hardcoded here the way the delivery PUT's are, because
   *  Content-Disposition embeds a filename the backend sanitises. */
  archive_headers?: Record<string, string>;
};
export function presignUploads(bookingId: string, files: PresignRequest[]) {
  return request<{ uploads: PresignedUpload[] }>(
    `/deliverables/presign-uploads/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    },
  );
}

/* ── Archive multipart upload — the "original" quality tier ────────────────
 *
 * Four small JSON calls wrapping B2's multipart control plane. Not one of them
 * carries image bytes: the browser PUTs each part straight to B2 with a URL
 * signed by `signArchiveParts`. The backend's whole role is issuing ids and
 * signatures and assembling a list of ETags the browser collected.
 */

export type ArchiveMultipartCreated = {
  /** The archive object key, derived server-side from the delivery key so the
   *  two share a nonce. Pass it back to every subsequent call. */
  key: string;
  upload_id: string;
  part_size: number;
  part_count: number;
};

/**
 * Begin a multipart upload for one file's archive copy.
 *
 * @param key the DELIVERY key this file was already presigned for — the
 *   archive key is derived from it, and the derivation re-checks that it
 *   belongs to this company and booking.
 */
export function createArchiveMultipart(
  bookingId: string,
  body: { key: string; filename: string; size: number; content_type?: string },
) {
  return request<ArchiveMultipartCreated>(
    `/deliverables/archive-multipart/create/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/**
 * Sign a WINDOW of part URLs, not the whole file. Signatures last 900 seconds
 * and a run lasts hours, so the engine asks for parts just ahead of where it is
 * uploading and re-asks for any that go stale while queued. Re-signing a part
 * number already signed is expected and safe.
 */
export function signArchiveParts(
  bookingId: string,
  body: { key: string; upload_id: string; part_numbers: number[] },
) {
  return request<{ parts: Array<{ part_number: number; url: string }> }>(
    `/deliverables/archive-multipart/sign-parts/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/**
 * Assemble the parts. The backend HeadObjects the result and rejects the
 * completion if the assembled ContentLength doesn't match `size`, so a
 * truncated or mis-assembled upload fails here rather than being recorded as a
 * good archive.
 */
export function completeArchiveMultipart(
  bookingId: string,
  body: {
    key: string;
    upload_id: string;
    size: number;
    parts: Array<{ PartNumber: number; ETag: string }>;
  },
) {
  return request<{ archive_public_url: string; size: number }>(
    `/deliverables/archive-multipart/complete/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/**
 * Discard an incomplete multipart upload. B2 bills the parts of an abandoned
 * upload as stored bytes indefinitely and nothing in the product would ever
 * surface them, so this is called on cancel and on terminal failure.
 */
export function abortArchiveMultipart(
  bookingId: string,
  body: { key: string; upload_id: string },
) {
  return request<{ aborted: boolean }>(
    `/deliverables/archive-multipart/abort/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/**
 * GET /deliverables/get-media/:booking_id — paginated, newest-first. The grid
 * loads `limit` items per page (default 100 server-side) and requests the next
 * page with `skip` as the user scrolls to the end. The first page (skip 0) also
 * returns `customFolders`, `total`, `totalCount` and `folderCounts`; later pages
 * return only `media`.
 */
/** The filters that define *which* photos a view shows, shared by the paged
 *  read and the unpaginated "Select all" id read so the two can never drift. */
export type MediaViewOptions = {
  customFolderId?: string;
  /** "Liked Media" view — only photos with at least one like. */
  onlyLiked?: boolean;
  /** "likes" → most-liked first (the Liked Media order); "captured" → capture time, oldest first (the gallery's order); "oldest" → oldest upload first; default is newest upload first. */
  sort?: "likes" | "recent" | "oldest" | "captured";
  /** Restrict likes to hosts / guests. */
  likedGuestType?: "host" | "guest";
  /** Restrict likes to guests in these teams (guest_sub_type). */
  likedGuestSubTypes?: string[];
  /** Restrict likes to these specific guest ids. */
  likedGuestIds?: string[];
  /** Smart Selects "All downloaded" — only photos guests downloaded. */
  onlyDownloaded?: boolean;
  /** With onlyDownloaded: only the photos EVERY one of these guests downloaded. */
  downloadedGuestIds?: string[];
  /** SES-01: only the photos of one upload session (exclusive with uploadDeviceId). */
  uploadSessionId?: string;
  /** SES-01: only the photos one camera took. */
  uploadDeviceId?: string;
};

function mediaViewParams(opts?: MediaViewOptions): URLSearchParams {
  const params = new URLSearchParams();
  if (opts?.customFolderId) params.set("custom_folder_id", opts.customFolderId);
  if (opts?.onlyLiked) params.set("only_liked", "true");
  if (opts?.sort) params.set("sort", opts.sort);
  if (opts?.likedGuestType) params.set("liked_guest_type", opts.likedGuestType);
  if (opts?.likedGuestSubTypes?.length)
    params.set("liked_guest_sub_types", opts.likedGuestSubTypes.join(","));
  if (opts?.likedGuestIds?.length)
    params.set("liked_guest_ids", opts.likedGuestIds.join(","));
  if (opts?.onlyDownloaded) params.set("only_downloaded", "true");
  if (opts?.onlyDownloaded && opts.downloadedGuestIds?.length)
    params.set("downloaded_guest_ids", opts.downloadedGuestIds.join(","));
  if (opts?.uploadSessionId) params.set("upload_session_id", opts.uploadSessionId);
  else if (opts?.uploadDeviceId) params.set("upload_device_id", opts.uploadDeviceId);
  return params;
}

export function getMedia(
  bookingId: string,
  opts?: MediaViewOptions & { skip?: number; limit?: number },
) {
  const params = mediaViewParams(opts);
  if (opts?.skip != null) params.set("skip", String(opts.skip));
  if (opts?.limit != null) params.set("limit", String(opts.limit));
  const qs = params.toString();
  return request<GetMediaResponse>(
    `/deliverables/get-media/${encodeURIComponent(bookingId)}${qs ? `?${qs}` : ""}`,
  );
}

/**
 * GET /deliverables/get-media/:booking_id?select_ids_only=true — every Media
 * `_id` in the view described by `opts`, with no pagination. Backs the grid's
 * "Select all", which must reach the whole folder (or the whole gallery on All
 * Media), not just the pages scrolled into the grid so far.
 *
 * These are Media `_id`s — the ids `deleteMedia` takes —
 * NOT the content-fingerprint `media_id`s that `getUploadedMediaIds` returns.
 */
export function getMediaIdsForView(bookingId: string, opts?: MediaViewOptions): Promise<string[]> {
  const params = mediaViewParams(opts);
  params.set("select_ids_only", "true");
  return request<{ ids: string[] }>(
    `/deliverables/get-media/${encodeURIComponent(bookingId)}?${params.toString()}`,
  ).then((res) => res.ids ?? []);
}

/**
 * GET /deliverables/archive-tiers/:booking_id — the booking-level archive
 * tiers plus the tier the last upload run used.
 *
 * These used to ride along on `get-media`'s first page. The tier lookup scans
 * every media document in the booking (134 ms on a 20,000-photo event,
 * measured server-side), which is a lot to pay on every gallery load for a
 * label on a row the studio may never open. Fetched once per event instead.
 */
export function getArchiveTiers(bookingId: string) {
  return request<{
    archive_tiers: ("4096" | "original")[];
    upload_quality_tier: "2560" | "4096" | "original" | null;
    /** Photo cap of a pay-per-event event; null (or absent, on an older API)
     *  when the event has no cap. Polled after a capacity purchase until the
     *  cap has grown. */
    photo_cap?: PhotoCap | null;
  }>(`/deliverables/archive-tiers/${encodeURIComponent(bookingId)}`);
}

/**
 * POST /deliverables/archive-download-urls/:booking_id — download URLs for the
 * unwatermarked archive copies of `mediaIds`.
 *
 * Same endpoint the guest gallery uses, and the ONLY place an `archive_url` is
 * handed out: `get-media` deliberately does not project it. A studio member is
 * never gated by `archive_download_access` (they own the media), but the check
 * still happens server-side rather than being assumed here.
 *
 * Ids with no archive object are silently absent from the result. Capped at 500
 * per call — chunk above that.
 */
export function getArchiveDownloadUrls(bookingId: string, mediaIds: string[]) {
  return request<{ media: ArchiveDownloadUrl[] }>(
    `/deliverables/archive-download-urls/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      // `request` does not add this — every POST here sets it explicitly.
      // Without it Express never parses the body, `media_ids` arrives undefined,
      // and the endpoint 400s; the caller then falls back to the delivery copy,
      // so the studio silently gets a 2560px file where they asked for an
      // original.
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ media_ids: mediaIds }),
    },
  ).then((res) => res.media ?? []);
}

/**
 * GET /deliverables/get-all-guests/:booking_id — every guest of the booking with
 * their like count. Powers the "Liked Media" per-guest filter (dashboard only)
 * and the Access & Sharing guest list.
 */
export function getAllGuests(bookingId: string, opts?: { guestType?: GuestAccessLevel; withDownloads?: boolean }) {
  const params = new URLSearchParams();
  if (opts?.guestType) params.set("guest_type", opts.guestType);
  // Adds each guest's `downloads_count` (Smart Selects "All downloaded").
  if (opts?.withDownloads) params.set("with_downloads", "true");
  const qs = params.toString();
  return request<GetAllGuestsResponse>(
    `/deliverables/get-all-guests/${encodeURIComponent(bookingId)}${qs ? `?${qs}` : ""}`,
  );
}

/**
 * Downloads the booking's guest list as a CSV (same endpoint as `getAllGuests`,
 * `exportCsv=true`). Runs a raw authenticated `fetch` (not the JSON `request`
 * helper) so the CSV blob and its filename survive, then triggers a browser
 * download via a throwaway anchor.
 */
/**
 * Fetches a CSV from the authenticated API and saves it with the file name the
 * server chose (its Content-Disposition), so the server is the one place that
 * names an export. Raw `fetch`, not the JSON `request` helper, so the blob and
 * its name survive.
 */
async function downloadAuthedCsv(path: string, fallbackName: string) {
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) {
    // A rate limit answers with a sentence of its own; show that rather than a status code.
    let message = `Export failed: ${res.status}`;
    if (res.status === 429) {
      try {
        const body = (await res.json()) as { message?: string };
        if (body?.message) message = body.message;
      } catch {
        /* keep the generic line */
      }
    }
    throw new ApiError(res.status, message, null);
  }
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const filename = /filename=([^;]+)/.exec(disposition)?.[1]?.trim() || fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function exportGuestsCsv(bookingId: string, opts?: { guestType?: GuestAccessLevel }) {
  const params = new URLSearchParams({ exportCsv: "true" });
  if (opts?.guestType) params.set("guest_type", opts.guestType);
  await downloadAuthedCsv(
    `/deliverables/get-all-guests/${encodeURIComponent(bookingId)}?${params.toString()}`,
    `${bookingId}_guests.csv`,
  );
}

/**
 * GET /bookings/export-all-leads: one CSV of every guest of every event of this
 * studio (streamed by the server; the file is saved as it is named there).
 * 429 carries a plain sentence when the hourly limit is used up.
 */
export async function exportAllLeadsCsv() {
  await downloadAuthedCsv("/bookings/export-all-leads", "all-events-leads.csv");
}

/**
 * POST /deliverables/revoke-guest-access/:guest_id — sets a Guest's access
 * LEVEL:
 *
 *   "guest"   their own photos plus the public folders
 *   "host"    the full gallery, exactly what the family passcode gives (every
 *             photo, the host-only download tiers, host hearts)
 *   "client"  everything a Host has, plus the Client level
 *
 * One endpoint for all three, despite the "revoke" in the URL: the route kept
 * its original name as it grew. Moving a Client to "host" removes Client and
 * keeps full access; moving one to "guest" removes both in one step.
 *
 * The three filters of `getAllGuests` use the same words and are mutually
 * exclusive there: "host" means Hosts who are not Clients.
 *
 * A 404 means the row was stale: another Member already made this change, and
 * the message says which way it went.
 */
export function setGuestAccessLevel(guestId: string, level: GuestAccessLevel) {
  return request<{ message: string; guest: Guest }>(
    `/deliverables/revoke-guest-access/${encodeURIComponent(guestId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ level }),
    },
  );
}

/**
 * GET /deliverables/get-media/:booking_id?ids_only=true — returns just the
 * `media_id`s of every media already saved for the booking (no pagination,
 * likes, or folder counts). The upload engine calls this before a run to skip
 * files that are already in the gallery when a folder is re-selected after a
 * cancelled/interrupted upload.
 */
export function getUploadedMediaIds(bookingId: string): Promise<string[]> {
  return request<{ media_ids: string[] }>(
    `/deliverables/get-media/${encodeURIComponent(bookingId)}?ids_only=true`,
  ).then((res) => res.media_ids ?? []);
}

/**
 * The same list plus `deletedMediaIds`: files that were deleted from this
 * event and are not in it now (`include_deleted=true`). Used by the upload
 * dialog on a pay per event event, where uploading one of them again uses the
 * event's upload allowance again. An API that predates the flag sends no
 * deleted list, which reads as none.
 */
export function getUploadedAndDeletedMediaIds(
  bookingId: string,
): Promise<{ mediaIds: string[]; deletedMediaIds: string[] }> {
  return request<{ media_ids: string[]; deleted_media_ids?: string[] }>(
    `/deliverables/get-media/${encodeURIComponent(bookingId)}?ids_only=true&include_deleted=true`,
  ).then((res) => ({ mediaIds: res.media_ids ?? [], deletedMediaIds: res.deleted_media_ids ?? [] }));
}

/**
 * DELETE /deliverables/delete-media — body `{ media_ids }`. Deletes the R2
 * objects and the DB rows in one call. Used for both single-image delete
 * (array of one) and multi-select delete. `media_ids` are Media `_id`s — never
 * pass optimistic placeholder ids (e.g. `optimistic-*`).
 */
export function deleteMedia(mediaIds: string[]) {
  return request<{ message: string }>("/deliverables/delete-media", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ media_ids: mediaIds }),
  });
}

/* ── Upload sessions and devices (SES-01) ────────────────────────────────── */

/** One upload of an event: a run of the web uploader, or (from the studio
 *  app) a camera connection, a phone folder or a photo-picker run. */
export type UploadSessionSummary = {
  id: string;
  source: "camera" | "folder" | "photos" | "web";
  client: "web" | "android" | "ios";
  /** The camera model the app read over USB, or the folder's name. */
  label: string | null;
  started_at: string;
  /** The end, or for a session never ended (`open`), its last photo's time. */
  ended_at: string | null;
  open: boolean;
  photo_count: number;
  devices: Array<{ id: string; label: string }>;
};

/** One camera body of the studio, with how many of this event's photos it took. */
export type UploadDeviceSummary = {
  id: string;
  /** The studio's name for it, else "Canon EOS R6" (plus "· …1234" when the
   *  studio has two bodies of that model). */
  label: string;
  make: string;
  model: string;
  serial_last4: string | null;
  name: string | null;
  photo_count: number;
};

export type UploadOrigins = {
  sessions: UploadSessionSummary[];
  devices: UploadDeviceSummary[];
  /** Photos uploaded before sessions were recorded. */
  earlier_uploads: { photo_count: number };
  /** Photos with no camera EXIF (and every photo from before SES-01). */
  unknown_device: { photo_count: number };
};

/** POST /deliverables/upload-sessions/:booking_id — start an upload session. */
export function createUploadSession(
  bookingId: string,
  body: { source: UploadSessionSummary["source"]; client: UploadSessionSummary["client"]; label?: string; device_type?: StudioDevice },
) {
  return request<{ upload_session_id: string }>(
    `/deliverables/upload-sessions/${encodeURIComponent(bookingId)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
}

/** POST /deliverables/upload-sessions/:booking_id/:session_id/end — idempotent. */
export function endUploadSession(bookingId: string, sessionId: string) {
  return request<{ message: string }>(
    `/deliverables/upload-sessions/${encodeURIComponent(bookingId)}/${encodeURIComponent(sessionId)}/end`,
    { method: "POST" },
  );
}

/** GET /deliverables/upload-sessions/:booking_id — the Media tab's Filter lists. */
export function getUploadOrigins(bookingId: string) {
  return request<UploadOrigins>(`/deliverables/upload-sessions/${encodeURIComponent(bookingId)}`);
}

/** PATCH /deliverables/upload-devices/:device_id — rename a camera for the whole studio ("" clears it). */
export function renameUploadDevice(deviceId: string, name: string) {
  return request<{ id: string; name: string | null; label: string }>(
    `/deliverables/upload-devices/${encodeURIComponent(deviceId)}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) },
  );
}

/**
 * POST /deliverables/publish-gallery/:booking_id — LEGACY. Events are live
 * from creation and uploads embed + sync automatically, so the app no longer
 * calls this. The backend keeps the route as an idempotent manual "sync now"
 * nudge (ops escape hatch); the function stays for parity with that.
 */
export function publishGallery(bookingId: string) {
  return request<{ message: string }>(
    `/deliverables/publish-gallery/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    },
  );
}

/**
 * POST /deliverables/update-gallery-activation-status/:booking_id — temporarily
 * deactivate (is_active=false) or reactivate (is_active=true) a published
 * gallery. Distinct from publish/republish: it does not re-run embeddings.
 */
export function updateGalleryActivationStatus(bookingId: string, isActive: boolean) {
  return request<{ message: string }>(
    `/deliverables/update-gallery-activation-status/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: isActive }),
    },
  );
}

/**
 * POST /deliverables/regenerate-family-passcode/:booking_id — mints a fresh
 * 6-digit family passcode for the event's delivery-landing-page and returns it.
 * Regenerating invalidates any passcode already shared with the family.
 */
export function regenerateFamilyPasscode(bookingId: string) {
  return request<{ message: string; family_passcode: string }>(
    `/deliverables/regenerate-family-passcode/${encodeURIComponent(bookingId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    },
  );
}

/**
 * PUT a blob to a presigned R2 URL. The presigned URL is short-lived and
 * carries SigV4 auth in the querystring; the browser just executes the PUT
 * and R2 stores the object.
 *
 * Throws `R2PutError` (with `.status`) for HTTP failures so the engine's
 * retry classifier can tell retryable (5xx/network) from terminal (4xx).
 */
export class R2PutError extends Error {
  status: number;
  body?: string;
  constructor(status: number, message: string, body?: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}
/**
 * Cache-Control the presign endpoint signs onto EVERY PUT it issues (delivery
 * copies, thumbnails and guest selfies alike). Object keys carry an 8-hex
 * nonce, so they are content-addressed and the bytes at a key can never change.
 *
 * ⚠ This value is part of the SigV4 canonical request, exactly like
 * Content-Type below: it MUST stay byte-identical to `IMMUTABLE_CACHE_CONTROL`
 * in the backend's media.service.js, and it MUST be sent on the PUT, or R2
 * rejects the request with SignatureDoesNotMatch. The R2 bucket's CORS policy
 * must also allow `cache-control` as a request header.
 *
 * The one exception is a guest selfie presigned with `no_store`. Its presign
 * answer names a no-cache header as `cache_control`, and the caller passes it
 * here (see `uploadCacheControlFor` in lib/upload-cache-control.ts). The value
 * lives there, so both stay in step.
 */
export async function putBlobToPresignedUrl(
  presignedUrl: string,
  blob: Blob,
  contentType: string,
  signal?: AbortSignal,
  cacheControl: string = UPLOAD_CACHE_CONTROL,
): Promise<void> {
  // ContentType MUST match what the URL was signed with — otherwise R2
  // returns SignatureDoesNotMatch. The presign endpoint defaults to
  // image/jpeg; if you change that there, change it here too.
  const res = await fetch(presignedUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType, "Cache-Control": cacheControl },
    body: blob,
    signal,
  });
  if (!res.ok) {
    // Surface R2's XML error body — it's how we'll diagnose CORS /
    // signature / bucket-policy issues during integration.
    let body = "";
    try {
      body = await res.text();
    } catch {
      /* ignore */
    }
    throw new R2PutError(
      res.status,
      `R2 PUT failed: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 240)}` : ""}`,
      body,
    );
  }
}

/**
 * PUT the 4096 archive blob to its presigned B2 URL.
 *
 * Separate from putBlobToPresignedUrl because the archive object's headers are
 * neither the delivery object's nor knowable to this client: the backend signs
 * a Content-Disposition containing a filename it sanitised, so the exact header
 * map comes back with the URL and is echoed here verbatim. Sending anything
 * else is a SignatureDoesNotMatch.
 */
export async function putArchiveBlob(
  presignedUrl: string,
  blob: Blob,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(presignedUrl, { method: "PUT", headers, body: blob, signal });
  if (!res.ok) {
    let body = "";
    try {
      body = await res.text();
    } catch {
      /* ignore */
    }
    throw new R2PutError(
      res.status,
      `B2 archive PUT failed: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 240)}` : ""}`,
      body,
    );
  }
}

/**
 * PUT one multipart part and return its ETag.
 *
 * `part` is a `Blob` from `file.slice()` — a lazy view over bytes still on
 * disk. `fetch` streams it from there, so this never materialises the slice in
 * memory and an "original" upload costs approximately no heap however large the
 * file is. Do not read the slice before passing it in.
 *
 * The ETag is read off the RESPONSE, which only works because the bucket's CORS
 * rule names `etag` in exposeHeaders (see src/scripts/b2-cors.py). A null here
 * means that rule is missing or was replaced, not that the upload failed.
 */
export async function putArchivePart(
  presignedUrl: string,
  part: Blob,
  signal?: AbortSignal,
): Promise<string> {
  const res = await fetch(presignedUrl, { method: "PUT", body: part, signal });
  if (!res.ok) {
    let body = "";
    try {
      body = await res.text();
    } catch {
      /* ignore */
    }
    throw new R2PutError(
      res.status,
      `B2 part PUT failed: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 240)}` : ""}`,
      body,
    );
  }
  const etag = res.headers.get("ETag");
  if (!etag) {
    throw new Error(
      "B2 did not expose an ETag on the part upload — the bucket's CORS rule is missing 'etag' in exposeHeaders (run src/scripts/b2-cors.py)",
    );
  }
  return etag;
}

/** Read the cached company id once — used for upload UI display only. */
export function getCachedCompanyId(): string | null {
  return getCompany()?._id ?? null;
}

/* ── Guest-facing client gallery ───────────────────────────────── */

/**
 * GET /deliverables/get-delivery-landing-page-by-unique-identifier/:unique_identifier
 * Public (no auth) — the guest gallery's first data fetch. A 400 means the slug
 * doesn't resolve → render not-found.
 */
export function getDeliveryLandingPageByUniqueIdentifier(uniqueIdentifier: string) {
  return request<{ deliveryLandingPage: DeliveryLandingPageData }>(
    `/deliverables/get-delivery-landing-page-by-unique-identifier/${encodeURIComponent(uniqueIdentifier)}`,
    { auth: false },
  );
}

/**
 * POST /auth/google/guest-refresh — silently re-mint a guest JWT from an expired
 * one. Returns the fresh token; rejects (401) when refresh isn't possible, so
 * the caller falls back to the full Google sign-in.
 */
export function refreshGuestToken(token: string) {
  return request<{ token: string }>("/auth/google/guest-refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
    auth: false,
  });
}

/**
 * WhatsApp OTP guest login — the primary sign-in path, Google being the
 * secondary fallback. All three calls run before a guest token exists, so
 * they're unauthenticated (`auth: false`) like `refreshGuestToken` above.
 * `phone` is always the plain 10-digit national number; the backend
 * normalizes it identically for all three endpoints (see
 * `normalizePhoneNumber`), so they resolve to the same guest doc.
 */

/**
 * POST /auth/guest-otp-login — sends the first code. 429 on cooldown. No
 * `name` here — the guest is created (or found) as "Guest" and the real name
 * is only ever written post-verification, via `updateGuestSubType`.
 */
export function requestGuestOtp(input: { uniqueIdentifier: string; phone: string }) {
  return request<{ message: string }>("/auth/guest-otp-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: input.phone,
      unique_identifier: input.uniqueIdentifier,
    }),
    auth: false,
  });
}

/** POST /auth/resend-otp — requires the guest to already exist (i.e. requestGuestOtp already ran). */
export function resendGuestOtp(input: { uniqueIdentifier: string; phone: string }) {
  return request<{ message: string }>("/auth/resend-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: input.phone,
      unique_identifier: input.uniqueIdentifier,
    }),
    auth: false,
  });
}

/**
 * POST /auth/verify-otp — on success returns a guest JWT identical in shape to
 * the Google-SSO path.
 *
 * No name is sent: the sign-in screen no longer asks for one. The lounge's
 * intake sheet collects it (through `updateGuestSubType`) for any Guest whose
 * name is missing or the "Guest" placeholder.
 */
export function verifyGuestOtp(input: {
  uniqueIdentifier: string;
  phone: string;
  code: string;
  /** The welcome screen's language choice (lib/guest-language.ts), saved on the guest. */
  language?: "en" | "hi" | null;
}) {
  return request<GuestOtpVerifyResponse>("/auth/verify-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone: input.phone,
      unique_identifier: input.uniqueIdentifier,
      code: input.code,
      ...(input.language ? { language: input.language } : {}),
    }),
    auth: false,
  });
}

/**
 * Tracking endpoint. Per BACKEND_NOTES, this endpoint is currently auth-protected
 * (backend bug) — we still call it without an Authorization header because the
 * client view is unauthenticated. Failures are logged but never thrown so they
 * cannot break the user flow.
 */
export async function trackEvent(
  id: string,
  trackingType: TrackingType,
  trackingData?: Record<string, unknown>,
): Promise<void> {
  const payload = {
    tracking_type: trackingType,
    // Always send an object so JSON.stringify never drops the field.
    tracking_data: trackingData ?? {},
  };
  try {
    const res = await fetch(
      `${API_BASE}/deliverables/create-delivery-landing-page-tracking/${encodeURIComponent(id)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) {
      let detail = "";
      try {
        detail = await res.text();
      } catch {
        // ignore
      }
      console.warn(
        `[trackEvent] ${trackingType} → ${res.status} ${res.statusText}`,
        detail,
      );
    }
  } catch (err) {
    console.warn(`[trackEvent] ${trackingType} failed`, err);
  }
}

/* ── Collections, studio side (Smart Selects, Locate, Access & Sharing) ──
 *
 * The same /collections routes the guest gallery uses, with the dashboard's
 * token. Every one of them answers 404 while the server's COLLECTIONS_ENABLED
 * is off: callers read that as "this studio has no collections" and render
 * exactly what they rendered before.
 */

const cb = (bookingId: string) => `/collections/${encodeURIComponent(bookingId)}`;
const jsonPost = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** Smart Selects' list: empty collections the studio did not make are left out. */
export function listStudioCollections(bookingId: string) {
  return request<CollectionList>(`${cb(bookingId)}?visible=studio`);
}

export function createStudioCollection(bookingId: string, name: string) {
  return request<{ collection: GuestCollection }>(cb(bookingId), jsonPost({ name }));
}

/** Rename, set the album size (a whole number, or null to clear it), or both. */
export function updateStudioCollection(
  bookingId: string,
  collectionId: string,
  patch: { name?: string; target_count?: number | null },
) {
  return request<{ collection: GuestCollection }>(`${cb(bookingId)}/${encodeURIComponent(collectionId)}`, jsonPost(patch, "PATCH"));
}

export function deleteStudioCollection(bookingId: string, collectionId: string) {
  return request<{ deleted: boolean; removed_items: number }>(`${cb(bookingId)}/${encodeURIComponent(collectionId)}`, {
    method: "DELETE",
  });
}

/** Add or remove Media `_id`s (at most 1,000 per call). */
export function writeStudioCollectionItems(bookingId: string, collectionId: string, action: "add" | "remove", mediaIds: string[]) {
  return request<WriteResult>(`${cb(bookingId)}/items`, jsonPost({ action, collection_id: collectionId, media_ids: mediaIds }));
}

/** Which collections each photo is in (at most 200 ids per call). */
export function getStudioMembership(bookingId: string, mediaIds: string[]) {
  return request<{ membership: Record<string, MembershipRef[]> }>(`${cb(bookingId)}/membership`, jsonPost({ media_ids: mediaIds }));
}

function curatorParams(q: CuratorFeedQuery, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  p.set("view", q.view);
  if (q.collectionId) p.set("collection_id", q.collectionId);
  if (q.inCollection) p.set("in_collection", q.inCollection);
  if (q.likedBy?.length) p.set("liked_by", q.likedBy.join(","));
  if (q.folderId) p.set("folder_id", q.folderId);
  if (q.sort) p.set("sort", q.sort);
  if (q.skip != null) p.set("skip", String(q.skip));
  if (q.limit != null) p.set("limit", String(q.limit));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/** A collection's own view (getMedia's item shape, plus collection data and `filename`). */
export function getStudioCollectionFeed(bookingId: string, q: CuratorFeedQuery) {
  return request<CuratorFeedPage>(`${cb(bookingId)}/media?${curatorParams(q)}`);
}

export function getStudioCollectionFeedIds(bookingId: string, q: CuratorFeedQuery) {
  return request<{ ids: string[]; total: number }>(
    `${cb(bookingId)}/media?${curatorParams({ ...q, skip: undefined, limit: undefined }, { ids_only: "true" })}`,
  );
}

/** Per-collection folder breakdowns (each photo under its primary folder). */
export function getStudioCollectionReview(bookingId: string) {
  return request<{ collections: ReviewCollection[] }>(`${cb(bookingId)}/review`);
}

/** Make sent collections drafts again, so the Client can change them. */
export function reopenStudioCollections(bookingId: string, collectionIds: string[]) {
  return request<{ reopened: string[]; already_draft: string[] }>(`${cb(bookingId)}/reopen`, jsonPost({ collection_ids: collectionIds }));
}

/** Locate Originals: every photo in these collections, with its placements. The
 *  backend can still add the old studio shortlist; Smart Selects no longer has
 *  one, so it is always asked not to. */
export function getLocateTargets(bookingId: string, collectionIds: string[]) {
  const p = new URLSearchParams();
  if (collectionIds.length) p.set("collection_ids", collectionIds.join(","));
  p.set("include_shortlist", "false");
  return request<LocateResponse>(`${cb(bookingId)}/locate?${p.toString()}`);
}

/** Access & Sharing: let a guest edit the album selection, or stop them. */
export function setStudioCollectionEditor(bookingId: string, guestId: string, enabled: boolean) {
  return request<{ guest: GuestControlRow; editors: EditorCount }>(
    `/guest-control/${encodeURIComponent(bookingId)}/editor`,
    jsonPost({ guest_id: guestId, enabled }),
  );
}

/* ── the bell ─────────────────────────────────────────────────────────── */

export function listNotifications(limit = 20) {
  return request<NotificationList>(`/notifications?limit=${limit}`);
}

export function markNotificationsRead(target: { ids: string[] } | { all: true }) {
  return request<{ unread_count: number }>("/notifications/read", jsonPost(target));
}


/* ── Change requests (a locked event name or cover) ────────────────── */

// The types live in change-request.ts (pure, so the Studio app syncs it); re-exported here for existing importers.
export type { ChangeRequest, ChangeRequestStatus, ChangeRequestType } from "./change-request.ts";

/** GET /bookings/change-requests/:booking_id: this event's requests, newest first. */
export function getChangeRequests(bookingId: string) {
  return request<{ requests: ChangeRequest[] }>(`/bookings/change-requests/${encodeURIComponent(bookingId)}`);
}

/**
 * POST /bookings/change-requests/:booking_id: ask the team to change a locked
 * name or cover. `value` is the new name, or the URL of a cover the studio just
 * uploaded; `mediaId` is the Media `_id` of one of the event's own photos.
 * 409 `already_pending` when one of that type is already waiting.
 */
export function createChangeRequest(
  bookingId: string,
  body: { type: ChangeRequestType; value?: string; mediaId?: string; reason?: string; sameClientConfirmed: boolean },
) {
  return request<{ request: ChangeRequest }>(`/bookings/change-requests/${encodeURIComponent(bookingId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: body.type,
      value: body.value,
      media_id: body.mediaId,
      reason: body.reason,
      // One event, one client: the "same client and occasion" box (change-v1.0).
      ...(body.sameClientConfirmed ? { same_client_confirmed: true, confirm_version: CHANGE_REQUEST_CONFIRM_VERSION } : {}),
    }),
  });
}
