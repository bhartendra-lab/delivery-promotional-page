import type { GuestMessageTemplates } from "./guest-invite.ts";
import type { DeliveryPreferences } from "./delivery-preferences";
import type { SocialPlatformKey } from "./social-platforms";
import type { ValidityExtensionRecord, ValidityOption } from "./event-validity";

export type EventType =
  | "Wedding"
  | "Pre-wedding"
  | "Engagement"
  | "Anniversary"
  | "Birthday"
  | "Corporate"
  | "Sports";

/**
 * Every event type, in the order the dashboard offers them: the four couple
 * types first, then the rest. Mirrors the backend's EVENT_TYPES in
 * events.model.js, which is what `create-booking` and `update-booking`
 * validate against, so a type added here must be added there too.
 */
export const EVENT_TYPES: EventType[] = [
  "Wedding",
  "Pre-wedding",
  "Engagement",
  "Anniversary",
  "Birthday",
  "Corporate",
  "Sports",
];

/** `value` as an EventType, or undefined when it is not one. `update-booking`
 *  rejects anything else, so a caller passing the event's current type through
 *  must drop a value it cannot vouch for (the "Event" placeholder shown while
 *  an event's type is unknown) rather than send it. */
export function knownEventType(value: string | null | undefined): EventType | undefined {
  return EVENT_TYPES.find((t) => t === value);
}

/** Who a person is to an event. "client" is everyone who is not the couple. */
export type EventClientRole = "bride" | "groom" | "client";

/** What a Studio can answer when asked how long a storage plan event lives. */
export type EventExpiryChoice = "1m" | "3m" | "6m" | "never" | "custom";

/** One person the Studio set the event up for, as `create-booking` takes them
 *  and as `get-booking-by-id` returns them (phone then in its stored
 *  `91XXXXXXXXXX` form). */
export type EventClient = {
  role: EventClientRole;
  name?: string;
  phone?: string;
};

/** The expiry answer as it travels to the API. `date` is "YYYY-MM-DD" and is
 *  sent only with "custom". */
export type EventExpiryInput = { choice: EventExpiryChoice; date?: string };

/**
 * Gallery appearance style variants — must match the backend
 * `delivery-landing-page` `style_variant` enum. Grouped by season skin for the
 * Gallery Design tab (see `GalleryDesignTab`).
 */
export type StyleVariant =
  | "Ivory & Rose"
  | "Blush Minimal"
  | "Sage Sanctuary"
  | "Marigold Bright"
  | "Festive Bloom"
  | "Maroon Velvet"
  | "Fine-Art Warm"
  | "Emerald Royal"
  | "Charcoal Editorial"
  | "Indigo Dusk";

export const STYLE_VARIANTS: StyleVariant[] = [
  "Ivory & Rose",
  "Blush Minimal",
  "Sage Sanctuary",
  "Marigold Bright",
  "Festive Bloom",
  "Maroon Velvet",
  "Fine-Art Warm",
  "Emerald Royal",
  "Charcoal Editorial",
  "Indigo Dusk",
];

/** Face-embedding job status carried on the booking. */
export type EmbeddingStatus =
  | "not_started"
  | "in_progress"
  | "completed"
  | "failed";

/**
 * Gallery publish status. Events are live ("published") from creation — there
 * is no publish/unpublish action; the studio only toggles `is_active`.
 * "archived" is set when the studio manually archives a storage-plan booking
 * (deactivates it and starts a 7-day countdown to auto-expiry). "expired" is
 * set by the cleanup job — after the 90-day window (Free/Event-based) or 7 days
 * after archiving — and tears down the media (the cover photo is spared).
 * "unpublished" survives in the union only for pre-migration legacy rows; the
 * dashboard reads it as published (there is no draft: lib/event-status).
 */
export type GalleryPublishStatus = "unpublished" | "published" | "archived" | "expired";

export type ContentType = "Images" | "Videos" | "Images & Videos";

export const CONTENT_TYPES: ContentType[] = [
  "Images",
  "Videos",
  "Images & Videos",
];

export type Provider =
  | "Kwikpic"
  | "Google Drive"
  | "WeTransfer"
  | "Samaro"
  | "Other";

export const PROVIDERS: Provider[] = [
  "Kwikpic",
  "Google Drive",
  "WeTransfer",
  "Samaro",
  "Other",
];

export type DeliveryUrl = {
  content_type: ContentType;
  url: string;
  provider: Provider;
};

export type TrackingType = "visit" | "delivery" | "review";

/**
 * Guest-derived engagement counts for a booking's gallery (from `getAllBookings`).
 *   visit   — guests who visited the gallery (one per guest)
 *   review  — guests who tapped "Leave a review" (review_button_clicked)
 *   contact — guests who tapped "Contact us"     (contact_button_clicked)
 */
export type TrackingCounts = {
  visit?: number;
  review?: number;
  contact?: number;
};

/** Canonical https URLs keyed by platform. The platform list lives in
 *  lib/social-platforms.ts, so a new platform needs no edit here. */
export type SocialLinks = Partial<Record<SocialPlatformKey, string>>;

export type WatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type WatermarkPreset = {
  _id: string;
  company_id: string;
  name?: string;
  image_url?: string;
  /** Opacity percentage (0–100). */
  opacity: number;
  position: WatermarkPosition;
  /** Mark width as a percentage of the photo's SHORTER edge (1–100), so
   *  landscape and portrait photos get the same mark (lib/r2-upload/geometry.ts). */
  size: number;
  is_default: boolean;
  createdAt: string;
  updatedAt: string;
};

export type Company = {
  _id: string;
  name: string;
  /** The Studio's own gallery invite per message language (lib/guest-invite.ts). */
  guest_message_templates?: GuestMessageTemplates;
  address?: string;
  business_email?: string;
  /** True only for a business_email that passed OTP verification. */
  business_email_verified?: boolean;
  /** Holds a new address while its OTP is in flight (see `whatsapp_pending_number`). */
  business_email_pending?: string;
  /** Asked at onboarding. Absent on studios created before they were asked. */
  city?: string;
  acquisition_source?: string;
  acquisition_source_other?: string;
  /** Default (dark) logo, shown on light surfaces. */
  logo?: string;
  /** Optional light logo, shown on dark surfaces; falls back to `logo`. */
  logo_light?: string;
  website?: string;
  gmb_link?: string;
  /** Legacy single-platform fields; superseded by `social_links`. */
  instagram_link?: string;
  facebook_link?: string;
  social_links?: SocialLinks;
  /** The one platform every Guest is asked to open once, before their first
   *  download in any of this Studio's galleries; null/absent means no required
   *  visit. Holds a platform key — the URL lives in `social_links`. */
  mandatory_visit_platform?: SocialPlatformKey | null;
  /** Company-wide master switch for every Guest-facing Google review
   *  affordance. Absent on a company cached before it existed: read `!== false`. */
  google_review_enabled?: boolean;
  google_place_id?: string;
  /** The studio's one phone number — always the number that passed WhatsApp OTP verification. */
  whatsapp_number?: string;
  /** True once the studio has completed WhatsApp OTP verification. */
  whatsapp_verified?: boolean;
  /** Holds a new number while its OTP is in flight during a post-onboarding number change. */
  whatsapp_pending_number?: string;
  /** True only for studios auto-created via "Get Started" (Google or email signup); gates /dashboard until onboarding_completed_at is stamped. */
  onboarding_required?: boolean;
  /** True when the studio explicitly said it has no Google Business listing during onboarding. */
  gmb_skipped?: boolean;
  /** Stamped when the studio finishes the last mandatory onboarding step (Google Business, after WhatsApp verification). */
  onboarding_completed_at?: number | null;
  /** One-shot flag for the post-onboarding welcome dialog. */
  welcome_dialog_seen_at?: number | null;
  /**
   * True when the studio has not paid yet: it can use the dashboard, but must
   * buy events or a storage plan before it can create an event. Read through
   * needsPlan() in lib/auth.ts, which treats an absent value (an older cached
   * company) as false.
   */
  plan_required?: boolean;
  /**
   * Which offers this studio may be shown, decided by the API: "new" (the free
   * first event), "referred" (its referral offer, never the free event) or
   * "customer" (no offers). Absent from an older API, which reads as before.
   * Read through offerAudienceOf() in lib/offer-audience.ts.
   */
  offer_audience?: "new" | "referred" | "customer";
  /**
   * The codes of the showcased offers this studio may be shown (the API's
   * showcaseVisibleTo, from switches on the coupon documents). Absent from an
   * older API. Read it through offerCodesOf() in lib/offer-audience.ts.
   */
  offer_codes?: string[];
  /**
   * Whether phones may add photos in the browser (the backend's
   * dashboard-settings switch). Off, or absent: phones are sent to the Studio
   * app. Read it through usePhoneUploadBlocked() in lib/useStudioPhone.ts.
   */
  phone_web_upload?: boolean;
  /* ── Custom gallery domain ────────────────────────────────────────────
   * Mirrors the pending/verified shape of business_email above. The backend
   * deliberately never sends `cloudflare_custom_hostname_id` (stripped in
   * withCustomDomainMeta), so it has no type here either. */
  /** The studio's live gallery hostname — only ever set once Cloudflare reports it active. */
  custom_domain?: string | null;
  /** Holds the in-flight hostname while DNS/certificate validation runs. */
  custom_domain_pending?: string | null;
  custom_domain_status?: CustomDomainStatus;
  /** Last human-readable failure from Cloudflare, shown verbatim in Settings. */
  custom_domain_error?: string | null;
  custom_domain_verified_at?: number | null;
  custom_domain_last_checked_at?: number | null;
  /** One-shot dismissal for the post-upgrade setup prompt. */
  custom_domain_reminder_dismissed_at?: number | null;
  /**
   * The CUSTOM_DOMAINS_ENABLED kill switch, surfaced on the company payload
   * rather than a second config endpoint. Optional because it is only carried
   * by the /onboarding company endpoints (the ones the Settings area reads and
   * writes) — a company cached from the login response won't have it, and an
   * absent flag must read as "off".
   */
  custom_domains_enabled?: boolean;
  createdAt: string;
  updatedAt: string;
};

/**
 * Where a studio's custom domain is in setup. Mirrors the backend enum exactly.
 *  none                 nothing configured
 *  pending_dns          waiting for the studio's CNAME to resolve through us
 *  pending_certificate  hostname validated, certificate still issuing
 *  active               live — the only state that mints links on this domain
 *  failed               needs the studio to act (CAA record, wrong CNAME, ...)
 *  moved                stopped pointing at us; Cloudflare drops it after 7 days
 */
export type CustomDomainStatus =
  | "none"
  | "pending_dns"
  | "pending_certificate"
  | "active"
  | "failed"
  | "moved";

/** `GET /onboarding/custom-domain/status` — everything the Settings tab renders. */
export type CustomDomainStatusResponse = {
  /** False on the Free plan. The tab renders its LOCKED state rather than an error. */
  allowed: boolean;
  status: CustomDomainStatus;
  /** The live hostname, present only when `status` is "active". */
  hostname: string | null;
  /** The hostname being set up (or the one that regressed), otherwise null. */
  pending_hostname: string | null;
  error: string | null;
  /** What the studio CNAMEs their hostname to. */
  cname_target: string;
  verified_at: number | null;
  last_checked_at: number | null;
};

/** `POST /onboarding/custom-domain/request` — the DNS record to go and create. */
export type CustomDomainRequestResponse = {
  message: string;
  hostname: string;
  status: CustomDomainStatus;
  record_type: "CNAME";
  /** The record NAME — the studio's own hostname. */
  name: string;
  /** The record VALUE — our fallback origin. */
  value: string;
};

/** Shared response shape for every endpoint that mutates and returns the Company. */
export type CompanyMutationResponse = { message: string; company: Company };

/** The four independent checkpoints behind the branding-readiness reminder — computed server-side, never re-derived on the client. */
export type BrandingCheckpoints = {
  google_business: boolean;
  studio_logo: boolean;
  business_email: boolean;
  social_links: boolean;
};

/**
 * `GET /onboarding/reminder-status` — drives both the watermark nudge
 * (before every upload) and the branding-readiness checklist (Access &
 * Sharing). Symmetric for both: `should_show` is `!complete && dismissed_at
 * == null`. Dismissal only ever happens via the dialog's explicit "Don't
 * show this again" checkbox — an unchecked "Skip for now" never touches
 * `dismissed_at`, so the reminder returns on the next attempt/visit.
 */
export type ReminderStatus = {
  watermark: {
    should_show: boolean;
    complete: boolean;
    preset_count: number;
    dismissed_at: number | null;
  };
  branding: {
    should_show: boolean;
    complete: boolean;
    dismissed_at: number | null;
    checkpoints: BrandingCheckpoints;
  };
  /**
   * The post-upgrade custom-domain prompt. Unlike the two above, `should_show`
   * is NOT simply `!complete && dismissed_at == null` — it is additionally
   * gated on the paid plan, the kill switch, a healthy subscription and setup
   * not already being under way. All of that is decided server-side; the client
   * never re-derives it. Optional so a response from an older backend still
   * type-checks and the dialog simply never opens.
   */
  custom_domain?: {
    should_show: boolean;
    complete: boolean;
    dismissed_at: number | null;
  };
};

export type LoginResponse = {
  token: string;
  user: Record<string, unknown>;
  company: Company;
};

/**
 * The individual account holder's own details — distinct from the
 * studio-level `Company`. Powers the owner's name on Studio Identity and
 * the "same as login email" business email shortcut on Studio Identity.
 * Backed by `GET/PUT /onboarding/get-user-details` and `/update-user-details`.
 */
export type UserProfile = {
  first_name?: string;
  last_name?: string;
  personal_contact?: string;
  /** Sign-in email, when there is one. Changed only through Settings → Sign-in details (with a code). */
  email?: string;
};

/** The signed-in user's ways in (GET /onboarding/get-user-details `sign_in`). */
export type SignInDetails = {
  email: string | null;
  email_verified: boolean;
  whatsapp_number: string | null;
  whatsapp_verified: boolean;
  has_google: boolean;
};

/**
 * Subscription service type, driving how usage is metered. Mirrors the backend
 * `Service.service_type` enum.
 *   - "Free" / "Event-based"  → event-count limits (bookings created this cycle)
 *   - "Monthly" / "Yearly"    → storage limits (GB used across non-expired bookings)
 */
export type ServiceType = "Free" | "Event-based" | "Monthly" | "Yearly";

export type DlpUsage = {
  /**
   * `used`/`limit`/`remaining` carry DIFFERENT UNITS depending on `service_type`:
   *   - count-based plans ("Free" | "Event-based") → event counts
   *   - storage-based plans ("Monthly" | "Yearly") → gigabytes (GB, backend-rounded to 2dp)
   * Use `isCountBasedPlan` / `isStorageBasedPlan` to branch, never a raw string compare.
   */
  used: number;
  /** Event count or GB cap. Null when the subscription is malformed/absent. */
  limit: number | null;
  /** Remaining events or GB (max(0, limit - used)). Null when limit is null. */
  remaining: number | null;
  service_type: ServiceType | null;
  month_start: string;
  status: "ok";
};

/** True for plans metered by number of events created (limit = event count). */
export function isCountBasedPlan(t: ServiceType | null | undefined): boolean {
  return t === "Free" || t === "Event-based";
}

/** True for plans metered by storage consumed (used/limit/remaining = GB). */
export function isStorageBasedPlan(t: ServiceType | null | undefined): boolean {
  return t === "Monthly" || t === "Yearly";
}

/**
 * Shared severity for a usage percentage, driving the green → orange → red story
 * used by the sidebar storage meter and the upload-modal size warning.
 *   < 70% → "ok" · 70–90% → "warning" · ≥ 90% → "danger"
 */
export function getUsageSeverity(pct: number): "ok" | "warning" | "danger" {
  if (pct >= 90) return "danger";
  if (pct >= 70) return "warning";
  return "ok";
}

/* ── Events / bookings ─────────────────────────────────────────── */

export type CustomFolder = {
  _id: string;
  name: string;
  booking_id: string;
  createdAt: string;
  /** Manual display order within the booking (drives sidebar + guest lounge order). */
  order?: number;
  /** "Highlights": a public folder is visible to guests without the family passcode. */
  visibility?: "private" | "public";
};

export type MediaItem = {
  _id: string;
  url: string;
  type: "image" | "video";
  booking_id: string;
  custom_folder_ids: string[];
  createdAt: string;
  /** Client-generated fingerprint id (`{booking}__{name}-{size}-{mtime}`). Projected
   *  by get-media; absent on optimistic (not-yet-persisted) items. */
  media_id?: string;
  /** Original client-side filename at upload (raw file.name). Stored on newer docs. */
  filename?: string;
  /** Total likes across all guests. Present on dashboard get-media (drives the
   *  "Liked Media" folder's badge + most-liked sort). Absent on optimistic items. */
  likes_count?: number;
  /** True when at least one host liked this photo (drives the filled heart in Smart
   *  Selects). Independent of the active who-filter; present only on smart loads. */
  host_liked?: boolean;
  /** Public URL of the 480px gallery-grid derivative. Absent on legacy media
   *  (uploaded before thumbnails landed), on videos, and where the client's
   *  thumbnail step failed — readers MUST fall back to `url`. Use `gridSrc`
   *  from lib/media-actions rather than reading this directly. */
  thumbnail_url?: string;
  /** Decoded pixel dimensions, captured client-side at upload. Absent on media
   *  uploaded before dimension capture landed — readers must fall back gracefully. */
  width?: number;
  height?: number;
  /** When the photo was TAKEN, ISO 8601: its EXIF date where the source had a
   *  usable one, otherwise the file's own timestamp, and the upload time as a
   *  last resort. Guest views are ordered by this, oldest first. Null on media
   *  uploaded before capture time landed and not yet backfilled. */
  captured_at?: string | null;
  /** Bytes of the 2560px delivery object. Summed by the download pre-flight to
   *  show an EXACT total size before anything is fetched. Absent on media
   *  uploaded before byte counts were recorded — readers treat that as 0. */
  size?: number;
  /** The archive (unwatermarked) tier this photo has, if any. Its URL is
   *  deliberately NOT in this response — mint it through
   *  `getArchiveDownloadUrls`, the only endpoint that hands one out. */
  archive_variant?: "4096" | "original" | null;
  /** Bytes of that archive object, for sizing an archive download up front. */
  archive_size?: number;
};

/**
 * A guest of a booking, from `GET /deliverables/get-all-guests/:booking_id`.
 * Powers the "Liked Media" per-guest filter — `likes_count` orders most-active first.
 */
export type Guest = {
  _id: string;
  name: string;
  email?: string;
  /** Guest's contact number — either `email` or `phone` is populated, not necessarily both. */
  phone?: string;
  guest_type: "guest" | "host";
  /**
   * How a Host came by full access: "studio" when a Member gave it from Access
   * & Sharing, "passcode" when they entered the family passcode. Absent or null
   * on a plain Guest (there is no access to have a source for) and on legacy
   * Hosts promoted before this was recorded, which every reader treats as
   * "passcode" — the passcode was the only way in at the time.
   */
  full_access_source?: "passcode" | "studio" | "client" | null;
  /**
   * The Client level. A Client is ALWAYS a Host as well (`guest_type` is
   * "host"), so every full-access check keeps working; this flag says which
   * Hosts are Clients. Absent on every row written before the level existed,
   * so read it `=== true`. Use `levelOf` (lib/guest-access.ts) rather than
   * branching on the raw fields.
   */
  is_client?: boolean;
  /** Who they are to the event. "client" for anyone marked from the Guest list. */
  client_role?: EventClientRole | null;
  /** "event_setup" when the Studio typed them in at creation, "studio" when a
   *  Member marked an existing Guest. Both hold the same level. */
  client_source?: "event_setup" | "studio" | null;
  /** True on a row created at event setup for someone who has not signed in yet. */
  invite_pending?: boolean;
  guest_sub_type?: string | null;
  /** Guest's own selfie photo (set once they face-match), if any. */
  selfie_url?: string | null;
  /** Present only while the backend serves profile faces: the guest's own face
   *  from a gallery photo, or null until one is found. See lib/profile-face.ts. */
  profile_face_url?: string | null;
  likes_count?: number;
  /** Different photos this guest has downloaded (Smart Selects "All downloaded"). */
  downloads_count?: number;
  /** ISO timestamp. Orders the Client block (bride, groom, then by this). */
  createdAt?: string;
  /**
   * May edit the album selection (collections). Present only while the
   * backend's COLLECTIONS_ENABLED is on; read `=== true`. Who gave it:
   * "client" from the gallery's Guest Control, "studio" from Access & Sharing.
   */
  collection_editor?: boolean;
  collection_editor_source?: "client" | "studio" | null;
};

export type GetAllGuestsResponse = {
  guests: Guest[];
  /** Present only while COLLECTIONS_ENABLED is on: the per-event editor cap. */
  collections?: { max_editors: number; editors_used: number };
};

/** POST /auth/verify-otp success body. */
export type GuestOtpVerifyResponse = {
  message: string;
  token: string;
  guest: Guest;
};

/**
 * What became of the WhatsApp invitations for a newly created event:
 *   "none"        nobody was added with a number
 *   "skipped"     the Studio unticked "Send them the gallery link on WhatsApp"
 *   "unavailable" the template is not live yet (or the send could not start)
 *   "sending"     one message per person is on its way
 * `count` is how many people that concerns. Absent from an older backend.
 */
export type ClientInvites = {
  /** "after_processing": numbers added while the photos were still being read;
   *  each person's WhatsApp invitation goes the moment the gallery is ready. */
  status: "none" | "skipped" | "unavailable" | "sending" | "after_processing";
  count: number;
  /** With "after_processing": the backend's rough seconds until ready, or null. */
  estimate_seconds?: number | null;
};

/**
 * GET /deliverables/processing-status/:booking_id. Whether the gallery is ready
 * for Guests to find their photos (every photo read by the AI and grouped), or
 * still getting ready. Read when the event opens and once after an upload —
 * never polled.
 */
export type GalleryProcessingStatus = {
  state: "ready" | "processing";
  /** Photos not read yet. */
  photos_waiting: number;
  /** An upload to this event is still running: no estimate until it ends. */
  uploading: boolean;
  /** Rough seconds until ready, as of the read, or null when unknown. */
  estimate_seconds: number | null;
  /** When it should be ready (ISO), or null. */
  estimated_ready_at: string | null;
  /** Guests and Clients have had the one "gallery is live" message. */
  first_notification_sent: boolean;
};

/** POST /bookings/add-couple-contacts success body: the booking's updated
 *  people record, and what became of the WhatsApp invitations. */
export type AddCoupleContactsResponse = {
  message: string;
  clients: EventClient[];
  client_invites?: ClientInvites;
};

export type CreateBookingResponse = {
  message: string;
  booking_id: string;
  client_invites?: ClientInvites;
  /** This is the only event the studio has (absent from an older API). */
  is_first_event?: boolean;
};

/**
 * A booking row as returned by `GET /bookings/get-all-bookings`. The backend
 * projects the lead's name as `name` and the linked event type as `event`.
 */
export type Booking = {
  _id: string;
  /** Lead/client name — used for the event title display. */
  name: string;
  /** Event type (from the first linked event) — used for the badge. */
  event?: EventType | string;
  createdAt: string;
  /** Tracking counts for the linked delivery landing page (may be empty). */
  trackings?: TrackingCounts;
  /**
   * Per-row fields projected by `getAllBookings` for the event cards. All
   * optional so responses from an older backend (before the projection
   * expansion) still type-check and degrade gracefully.
   */
  /** Event start date — unix seconds, may be null. */
  event_date?: number | null;
  /** Event city (from the linked event), may be absent. */
  location?: string;
  /** Whether the gallery is still active (not manually deactivated). */
  is_active?: boolean;
  gallery_publish_status?: GalleryPublishStatus;
  /** Number of indexed faces in the gallery. */
  total_faces?: number;
  /** The Studio's own expiry for a storage plan event (epoch ms, end of that
   *  day in IST): the day it is archived automatically. Absent means never. */
  event_expiry_at?: number | null;
  /** R2 cover image URL from the delivery landing page. */
  background_image?: string;
  /** Public slug for the delivery landing page. */
  unique_identifier?: string;
  /**
   * The plan the booking was created under. Drives the expiry model: Free/
   * Event-based auto-expire 90 days from `createdAt`; Monthly/Yearly only expire
   * once archived (7 days from `gallery_archived_at`). Optional so older backend
   * responses still type-check.
   */
  service_type?: ServiceType | string | null;
  /** Epoch ms the booking was archived (set on archive). Null/absent otherwise. */
  gallery_archived_at?: number | null;
  /**
   * Pay per event only: the last moment this event is live (epoch ms, the end
   * of that day in IST), with any paid extension included. Null on a storage
   * plan event; absent from a backend that predates validity extensions, in
   * which case the card falls back to `createdAt` + 90 days.
   */
  validity_ends_at?: number | null;
  /** That moment has passed: the gallery reads as closed to Guests, and its
   *  photos are deleted about a day later. */
  validity_lapsed?: boolean;
  /**
   * Pay per event only: the event's validity has not started yet. It starts
   * on the first photo or video uploaded (or by itself on
   * `validity_starts_by`), and `validity_ends_at` is null until then. Absent
   * from a backend that predates the first-upload rule.
   */
  validity_pending?: boolean;
  /** Epoch ms: the latest the validity starts, if nothing is uploaded first. */
  validity_starts_by?: number | null;
  /** How many days the validity runs once it starts (90). */
  validity_window_days?: number | null;
  /** Epoch ms the validity started (first upload, or creation on an older event). */
  validity_started_at?: number | null;
  /** Number of custom folders in this booking's gallery. */
  folder_count?: number;
  /** Number of media items (photos/videos) in this booking's gallery. */
  media_count?: number;
};

/**
 * Parallels the old `ListResponse` shape. The backend currently returns only
 * `bookings`; the aggregate/pagination fields stay optional so the UI can use
 * them if the endpoint starts returning them.
 */
export type BookingsListResponse = {
  bookings: Booking[];
  totalPages?: number;
  totalTrackings?: number;
  visitTrackings?: number;
  deliveryTrackings?: number;
  reviewTrackings?: number;
  /** Company-wide status counts (all statuses, ignoring the current page's
   *  status/pagination filter). Optional so older backends still type-check. */
  summary?: { live: number; deactivated?: number; archived: number };
  /** The Events page's four filter counts: company-wide, ignoring the current filter, search and page. */
  counts?: { all: number; active: number; deactivated: number; archived: number };
  /** The size of the filtered set, when no search narrows it; null otherwise. Gives exact page numbers. */
  total?: number | null;
};

/**
 * Full booking detail from `GET /bookings/get-booking-by-id/:booking_id/:service`.
 *
 * The backend flattens the join into a single object: `name` (the lead/event
 * name), `event_type`, `event_date` (numeric epoch from the event's
 * `start_date`), plus the delivery-landing-page fields (`background_image`,
 * `custom_message`, `style_variant`, `include_company_branding`). Publish-state
 * fields are read defensively — the projection may omit them, in which case the
 * client falls back to its locally-persisted publish state.
 */
export type BookingDetail = {
  booking_id?: string;
  /** Event/lead name. */
  name?: string;
  event_type?: string;
  /** Numeric epoch (ms). May come back `null` when unset. */
  event_date?: number | null;
  /** Current cover image (delivery-landing-page `background_image`). */
  background_image?: string;
  /** Cover focal point as CSS object-position, e.g. "50% 35%". */
  background_position?: string;
  custom_message?: string;
  style_variant?: string;
  include_company_branding?: boolean;
  /** Public shared-link slug (delivery-landing-page `unique_identifier`). */
  unique_identifier?: string;
  /** Family passcode that unlocks the full gallery in-lounge. */
  family_passcode?: string;
  /** Guest teams / sub-types (delivery-landing-page `guest_types`). */
  guest_types?: string[];
  /**
   * Event-scoped guest delivery preferences (delivery-landing-page
   * `delivery_preferences`). Read through `normalizeDeliveryPreferences` —
   * never key into it directly: an absent key means "the default", and an
   * absent boolean reads as `false` at the call site.
   */
  delivery_preferences?: Partial<DeliveryPreferences>;
  /** Publish / activation state from the booking (read defensively). */
  gallery_publish_status?: GalleryPublishStatus;
  gallery_published_at?: number;
  /** Note the backend field really is spelt with three Ls. */
  galllery_republished_at?: number;
  gallery_deactivated_at?: number;
  /** Activation toggle — false = gallery temporarily deactivated. */
  is_active?: boolean;
  embedding_status?: EmbeddingStatus;
  /** True when new media was uploaded since the last publish (needs republish). */
  media_out_of_sync?: boolean;
  unsynced_media_count?: number;
  /** The plan the booking was created under (drives the archive/expiry model). */
  service_type?: ServiceType | string | null;
  /** Epoch ms the booking was archived (set on archive). Null/absent otherwise. */
  gallery_archived_at?: number | null;
  /**
   * The Studio's own expiry for a storage plan event. Absent or null on both
   * means "never", which is what every event created before the fields
   * existed reads as. `event_expiry_at` is epoch ms, the end of that day in
   * IST; the event is archived (not deleted) once it passes.
   */
  event_expiry_choice?: EventExpiryChoice | null;
  event_expiry_at?: number | null;
  /** The people the Studio set the event up for. A record only: whether
   *  someone is a Client is decided by the Guest list, never by this. */
  clients?: EventClient[];
  /**
   * What this event may still change, decided by the backend from the plan the
   * EVENT was created under. Pay per event: the name is locked from creation,
   * and the cover once one is set. Absent from an older backend, which reads
   * as unlocked.
   */
  name_locked?: boolean;
  cover_locked?: boolean;
  /** Reusable QR linked to this event, if any (joined by `getBookingById`).
   *  Both absent when no QR points here. */
  qr_unique_id?: string;
  qr_image_url?: string;
  /**
   * Pay per event validity (see lib/event-validity.ts). `validity_ends_at` is
   * the last moment the event is live; null on a storage plan event, and every
   * field is absent from a backend that predates validity extensions.
   */
  validity_ends_at?: number | null;
  validity_lapsed?: boolean;
  /**
   * Pay per event only: the event's validity has not started yet. It starts
   * on the first photo or video uploaded (or by itself on
   * `validity_starts_by`), and `validity_ends_at` is null until then. Absent
   * from a backend that predates the first-upload rule.
   */
  validity_pending?: boolean;
  /** Epoch ms: the latest the validity starts, if nothing is uploaded first. */
  validity_starts_by?: number | null;
  /** How many days the validity runs once it starts (90). */
  validity_window_days?: number | null;
  /** Epoch ms the validity started (first upload, or creation on an older event). */
  validity_started_at?: number | null;
  /** Still live and neither archived nor expired: an extension can be bought. */
  validity_extendable?: boolean;
  /** The periods on sale for THIS event, each with the date it would run to.
   *  Empty once it can no longer be extended. */
  validity_options?: ValidityOption[];
  /** Whether each option's `price` includes GST. Absent means it does. */
  validity_gst_inclusive?: boolean;
  /** The newest ten extensions, newest first. */
  validity_extensions?: ValidityExtensionRecord[];
  validity_extension_count?: number;

  /** Legacy/optional fields kept for backwards-compatible reads. */
  _id?: string;
  event_name?: string;
  createdAt?: string;
  lead?: { _id: string; name: string };
  events?: Array<{ _id?: string; name?: string; event_type?: string }>;
};

export type BookingDetailResponse = {
  booking: BookingDetail;
};

/* ── Reusable QR ───────────────────────────────────────────────── */

/**
 * The event a QR currently points at, as flattened by `getAllQRCodes`. Null on
 * the QR when it's unlinked. A "live" event is `gallery_publish_status:
 * "published"`; `is_active: false` means published-but-temporarily-deactivated
 * (still counts as live — badge it, don't hide it).
 */
export type AssignedEventSummary = {
  booking_id: string;
  delivery_landing_page_id: string;
  name: string;
  event_type?: string;
  background_image?: string;
  unique_identifier?: string;
  gallery_publish_status?: GalleryPublishStatus;
  is_active?: boolean;
};

/**
 * A studio's reusable QR — one printed sticker/stand that can be re-pointed at
 * whichever event is currently live. `qr_image_url` is a public R2 URL (download
 * it client-side like any other media; no proxy). `color_code` is the picked hex.
 */
export type QrCode = {
  _id: string;
  unique_id: string;
  qr_image_url: string;
  color_code: string;
  createdAt: string;
  assigned_event: AssignedEventSummary | null;
};

export type GetMediaResponse = {
  media: MediaItem[];
  customFolders?: CustomFolder[];
  /** Count of media in the requested view (active folder, or all). Drives "load more". */
  total?: number;
  /** Count of all media in the booking. Drives the header + "All Media" total. */
  totalCount?: number;
  /** Per-folder media membership counts, keyed by folder id. Drives the sidebar. */
  folderCounts?: Record<string, number>;
  /** Count of media with at least one like. Drives the Smart Selects header. */
  likedCount?: number;
  /** Count of media any guest has downloaded. Drives "All downloaded" in Smart Selects. */
  downloadedCount?: number;
  /** Always true for the dashboard (the studio owns its own media); present so
   *  the same download pre-flight code reads one field in both hosts. */
  archive_access?: boolean;
  /** Every archive quality tier this booking holds, e.g. `["original", "4096"]`
   *  for an event whose upload runs mixed them; empty on a HD-only event. The
   *  tier is chosen per RUN, not per booking, so this is a set rather than one
   *  value. Booking-wide (not per page), returned on the first page only.
   *  Drives which delivery preferences are worth showing and what they're
   *  called. */
  archive_tiers?: ("4096" | "original")[];
  /** The quality tier the last upload run for this event used. Seeds the upload
   *  dialog's selector so a studio decides once per event. Null on an event
   *  never uploaded to. Dashboard only, first page only. */
  upload_quality_tier?: "2560" | "4096" | "original" | null;
};

/* ── Guest-facing client gallery ───────────────────────────────── */

/**
 * Public event payload from
 * `GET /deliverables/get-delivery-landing-page-by-unique-identifier/:unique_identifier`.
 * Company branding fields render only when `include_company_branding === true`.
 */
export type DeliveryLandingPageData = {
  delivery_landing_page_id: string;
  booking_id: string;
  company_id: string;
  event_name?: string;
  /** Numeric epoch (ms) — the event's start_date. May be null/absent. */
  event_date?: number | null;
  event_type?: string;
  custom_message?: string;
  background_image?: string;
  /** CSS object-position for the cover focal point, e.g. "50% 35%". */
  background_position?: string;
  style_variant?: string;
  include_company_branding?: boolean;
  guest_types?: string[];
  /**
   * Event-scoped guest delivery preferences, projected raw by the backend so a
   * future preference costs no projection edit. Readers MUST go through
   * `normalizeDeliveryPreferences` — the object (or any key in it) is absent on
   * every gallery created before that preference existed.
   */
  delivery_preferences?: Partial<DeliveryPreferences>;
  company_name?: string;
  company_logo?: string;
  company_logo_light?: string;
  company_address?: string;
  company_whatsapp_number?: string;
  /** @deprecated legacy KV alias — read company_whatsapp_number first, this is a fallback for pages published before the contact_number removal. */
  company_contact_number?: string;
  company_website?: string;
  company_gmb_link?: string;
  company_instagram_link?: string;
  company_facebook_link?: string;
  company_social_links?: SocialLinks;
  company_google_place_id?: string;
  /** The Studio's required visit platform, raw. Read it only through
   *  `resolveSocialVisitGate`, which also checks the URL still exists. */
  company_mandatory_visit_platform?: string | null;
  /** Company-wide review switch. Absent on a company that predates it, and
   *  absent must read as ON — compare `!== false`. */
  company_google_review_enabled?: boolean;
  company_guest_message_templates?: GuestMessageTemplates;
  company_watermark_url?: string;
  /** Activation toggle from the booking — false = studio has temporarily paused the gallery. */
  is_active?: boolean;
  /** Epoch ms. Sent only for an ARCHIVED gallery: the moment its photos become
   *  due for deletion, seven days after it was archived. The gallery stays open
   *  till then and counts down to this (lib/gallery-closing.ts). */
  closes_at?: number;
  /** Publish state from the booking — "expired" means the gallery's access window has closed. */
  gallery_publish_status?: GalleryPublishStatus;
  /** Total media count for the booking — not folder-scoped, just a number, safe pre-auth. */
  photo_count?: number;
  /** @deprecated Always an empty array. It carried the old welcome screen's
   *  strip of teaser photos, which is retired (the landing page is the cover
   *  alone); the backend keeps sending `[]` only for app builds already
   *  installed on phones. Read `has_public_photos` instead. */
  sample_media_urls?: string[];
  /** At least one public ("Highlights") folder holds media, so a Guest without the
   *  passcode has something to see even with face search off. Sent by every current
   *  backend; the `?? sample_media_urls.length > 0` fallback readers use only matters
   *  for a backend that predates it. */
  has_public_photos?: boolean;
};

/** A media item as returned to guests by `get-media` (carries `media_id` + likes). */
export type GuestMediaItem = {
  _id: string;
  media_id: string;
  url: string;
  type: "image" | "video";
  custom_folder_ids: string[];
  createdAt: string;
  likes_count?: number;
  /** True when the current guest has liked this photo (drives persisted hearts). */
  liked_by_me?: boolean;
  /** Public URL of the 480px gallery-grid derivative. Absent on legacy media
   *  (uploaded before thumbnails landed), on videos, and where the client's
   *  thumbnail step failed — readers MUST fall back to `url`. Use `gridSrc`
   *  from lib/media-actions rather than reading this directly. */
  thumbnail_url?: string;
  /** Decoded pixel dimensions, captured client-side at upload. Absent on media
   *  uploaded before dimension capture landed — the gallery falls back to its
   *  legacy no-reserved-height masonry behavior for those. */
  width?: number;
  height?: number;
  /** When the photo was TAKEN, ISO 8601: its EXIF date where the source had a
   *  usable one, otherwise the file's own timestamp, and the upload time as a
   *  last resort. Guest views are ordered by this, oldest first. Null on media
   *  uploaded before capture time landed and not yet backfilled. */
  captured_at?: string | null;
  /** Bytes of the 2560px delivery object. Summed by the download pre-flight to
   *  show an EXACT total size before anything is fetched. Absent on media
   *  uploaded before byte counts were recorded — readers treat that as 0. */
  size?: number;
  /** The archive (unwatermarked) tier this photo has, if any. Its URL is
   *  deliberately NOT in this response — mint it through
   *  `getArchiveDownloadUrls`, the only endpoint that hands one out. */
  archive_variant?: "4096" | "original" | null;
  /** Bytes of that archive object, for sizing an archive download up front. */
  archive_size?: number;
};

export type GuestMediaResponse = {
  media: GuestMediaItem[];
  customFolders?: CustomFolder[];
  total?: number;
  totalCount?: number;
  folderCounts?: Record<string, number>;
  /** DERIVED server-side: may THIS viewer choose an archive (unwatermarked)
   *  tier? Drives whether the download pre-flight renders a tier selector, and
   *  nothing more — `archive-download-urls` re-checks independently and is the
   *  real gate. Absent on later pages and on older servers; treat as false. */
  archive_access?: boolean;
};

/** One archive object's minted URL, from `archive-download-urls`. Ids the
 *  server declines or has no archive for are simply absent from the list. */
export type ArchiveDownloadUrl = {
  media_id: string;
  url: string;
  filename: string;
  size: number | null;
  variant?: "4096" | "original";
};

/** The current guest's restorable session, from `get-guest-session`. */
export type GuestSession = {
  name?: string;
  email?: string;
  /** "host" once the family passcode has been entered; "guest" otherwise. */
  guest_type: "guest" | "host";
  /**
   * The Client level (a Client is a Host too, so `guest_type` above is already
   * "host" for one). Nothing in the Guest gallery renders these yet; they are
   * here so a Client-only feature can read them when one exists.
   */
  is_client?: boolean;
  client_role?: EventClientRole | null;
  /**
   * The server's verdict: may this guest work with collections (a Client, or
   * a guest a Client made an editor)? Present only while COLLECTIONS_ENABLED
   * is on; read through `capabilities` in lib/collections/logic.ts.
   */
  can_edit_collections?: boolean;
  guest_sub_type: string | null;
  selfie_url: string | null;
  /**
   * Present only while the backend serves profile faces (PROFILE_FACE_ENABLED):
   * the guest's own face cropped from a gallery photo they are matched in, or
   * null until one is found. Its presence means the selfie is never shown. See
   * lib/profile-face.ts.
   */
  profile_face_url?: string | null;
  has_selfie: boolean;
  /**
   * The validated selfie id. Its presence is what tells the lounge to run
   * `search-selfie` (which searches with the stored selfie, whatever id is
   * sent). The matched media_ids are cached in `sessionStorage` to paint with
   * (see `getCachedMediaIds`) and stored server-side, which is the copy
   * `get-media` trusts.
   */
  selfie_id: string | null;
  /**
   * Epoch ms this Guest opened the Studio's required visit link for this event,
   * or null. Server-side, so it survives a reload and a second device. Once set
   * the Guest is never asked again, whatever the Studio changes afterwards —
   * satisfaction deliberately ignores which platform it was.
   */
  mandatory_link_visited_at?: number | null;
  mandatory_link_platform?: string | null;
  /**
   * Epoch ms this Guest chose "Skip for now" on the selfie screen, or null.
   * Server-side, so it survives a reload and a second device — a Guest who
   * skipped is never sent back to that screen on their own. The SELFIE still
   * wins when deciding where they land: this only matters while there is none.
   */
  face_scan_skipped_at?: number | null;
  /** The UI language picked on the welcome screen and saved at sign-in. */
  language?: "en" | "hi" | null;
};

