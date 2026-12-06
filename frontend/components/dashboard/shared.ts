// `event_date` is written as epoch milliseconds by every known write path
// (AddEventModal, EventWorkspace's edit-details sheet, and the Vyavasth CRM's
// event form all save `.getTime()` directly) — but older rows may still hold
// unix seconds (~1.7e9) from before those paths existed. Normalize to ms by
// magnitude rather than assuming one unit: any plausible event date in
// seconds is < 1e12; anything larger is already ms.
function toMillis(v: number): number {
  return v < 1e12 ? v * 1000 : v;
}

/** "6 Dec 2026" on every computer, on the India calendar day: the browser's
 *  own locale gave "Dec 6, 2026" on a US-English machine. */
const DASHBOARD_DATE: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "Asia/Kolkata",
};

export function formatEventDate(epochMs?: number): string {
  if (!epochMs) return "—";
  const date = new Date(toMillis(epochMs));
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", DASHBOARD_DATE);
}

export function formatCreatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", DASHBOARD_DATE);
}

export function toDateInputValue(epochMs?: number): string {
  if (!epochMs) return "";
  const date = new Date(toMillis(epochMs));
  if (Number.isNaN(date.getTime())) return "";
  const yyyy = date.getFullYear().toString().padStart(4, "0");
  const mm = (date.getMonth() + 1).toString().padStart(2, "0");
  const dd = date.getDate().toString().padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Returns epoch milliseconds, matching how `event_date` is saved everywhere. */
export function fromDateInputValue(value: string): number | undefined {
  if (!value) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  const date = new Date(y, m - 1, d);
  return date.getTime();
}

/* ── Archive / expiry countdown ─────────────────────────────────── */

const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * Days remaining until `sinceMs + windowDays` elapses, clamped at 0 (never
 * negative). Mirrors the nightly gallery-cleanup cron's arithmetic exactly so
 * the UI never predicts a different expiry day than the one the sweep uses.
 */
export function daysRemaining(sinceMs: number, windowDays: number): number {
  const elapsed = Date.now() - sinceMs;
  return Math.max(0, Math.ceil(windowDays - elapsed / DAY_MS));
}

/**
 * `tone: "info"` is not a warning at all: a pay per event event whose validity
 * has not started (nothing uploaded yet). It carries the latest day the clock
 * starts by itself in `detail`. Absent tone means the countdown tones
 * (warning, danger in the last week).
 */
export type ExpiryWarning = { daysLeft: number; label: string; tone?: "info"; detail?: string } | null;

/** How close a storage plan event's own expiry must be before its card warns. */
const EXPIRY_WARNING_WINDOW_DAYS = 30;

/** Base lifetime of a pay per event event, in days. Used ONLY for a row from a
 *  backend that predates `validity_ends_at`; the API is the authority. */
const LEGACY_PAY_PER_EVENT_DAYS = 90;

/**
 * Resolve the "expires in X days" warning for a booking row, matching the
 * three cron paths:
 *   - Free / Event-based → the row's own `validity_ends_at`, which the API
 *     computes and which moves out when the event is extended. Once that has
 *     passed (`validity_lapsed`) the event is closed to Guests and reads
 *     "Closed", in the danger tone (daysLeft 0): its photos are deleted about
 *     a day later. A row from an older backend carries neither field and falls
 *     back to 90 days from `createdAt`.
 *   - archived (any plan, in practice Monthly/Yearly) → 7 days from archive
 *   - a live Monthly/Yearly event with its own expiry → ARCHIVED (not deleted)
 *     on that day, so it says "Archives", and only inside the last 30 days
 * Expired bookings never warn; a Monthly/Yearly event with no expiry, or one
 * further than 30 days out, never warns.
 */
export function getExpiryWarning(row: {
  service_type?: string | null;
  gallery_publish_status?: string;
  createdAt?: string;
  gallery_archived_at?: number | null;
  event_expiry_at?: number | null;
  validity_ends_at?: number | null;
  validity_lapsed?: boolean;
  validity_pending?: boolean;
  validity_starts_by?: number | null;
  validity_window_days?: number | null;
}): ExpiryWarning {
  if (row.gallery_publish_status === "expired") return null; // never a warning
  if (row.gallery_publish_status === "archived") {
    if (!row.gallery_archived_at) return null;
    const daysLeft = daysRemaining(row.gallery_archived_at, 7);
    return {
      daysLeft,
      label: daysLeft <= 0 ? "Expires today" : `Expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    };
  }
  if (row.service_type === "Free" || row.service_type === "Event-based") {
    // Nothing uploaded yet: the validity has not started, so there is no
    // countdown. Checked before the legacy createdAt fallback below, which
    // would otherwise invent one.
    if (row.validity_pending) {
      const days = row.validity_window_days ?? LEGACY_PAY_PER_EVENT_DAYS;
      const by = typeof row.validity_starts_by === "number" ? formatEventDate(row.validity_starts_by) : null;
      return {
        daysLeft: Number.POSITIVE_INFINITY,
        label: "Validity starts on first upload",
        tone: "info",
        detail: by
          ? `${days} days start the day you upload the first photo or video, or on ${by} if nothing is uploaded by then.`
          : `${days} days start the day you upload the first photo or video.`,
      };
    }
    if (typeof row.validity_ends_at === "number") {
      if (row.validity_lapsed || Date.now() > row.validity_ends_at) return { daysLeft: 0, label: "Closed" };
      // The end is always the last millisecond of a day, so the whole days
      // still to come are one fewer than the days the remaining time rounds up
      // to: on the last day itself it is live till midnight and reads "today".
      const daysLeft = Math.max(0, daysRemaining(row.validity_ends_at, 0) - 1);
      return {
        daysLeft,
        label: daysLeft <= 0 ? "Expires today" : `Expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
      };
    }
    if (!row.createdAt) return null;
    const daysLeft = daysRemaining(new Date(row.createdAt).getTime(), LEGACY_PAY_PER_EVENT_DAYS);
    return {
      daysLeft,
      label: daysLeft <= 0 ? "Expires today" : `Expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    };
  }
  if (
    (row.service_type === "Monthly" || row.service_type === "Yearly") &&
    row.gallery_publish_status === "published" &&
    typeof row.event_expiry_at === "number"
  ) {
    // Days until the expiry instant itself: the same arithmetic as the windows
    // above, with the window already folded into the timestamp.
    const daysLeft = daysRemaining(row.event_expiry_at, 0);
    if (daysLeft > EXPIRY_WARNING_WINDOW_DAYS) return null;
    return {
      daysLeft,
      label: daysLeft <= 0 ? "Archives today" : `Archives in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
    };
  }
  return null; // Monthly/Yearly with no expiry near → no warning
}
