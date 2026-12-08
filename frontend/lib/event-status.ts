/**
 * One reading of "what state is this event in", for every screen that shows it.
 *
 * Before this, the event cards read `gallery_publish_status` alone and said
 * "Live" for a gallery the studio had switched off (deactivating only sets
 * `is_active = false`; the publish status stays `published`). Everything that
 * shows or counts an event's state now goes through `eventDisplayStatus`.
 *
 * Pure, so the Studio app and the node tests share it.
 */

export type EventDisplayStatus = "live" | "deactivated" | "archived" | "expired";

type StatusInput = {
  /**
   * `published`, `archived` or `expired`. An older row can still say
   * `unpublished`: events go live the moment they are created now, so that
   * reads as published. Absent reads as published.
   */
  gallery_publish_status?: string | null;
  /** False once the studio deactivated the gallery. Absent (an older event) reads as active. */
  is_active?: boolean | null;
};

/**
 * Order matters: an archived or expired event is over whatever its switch says.
 * Only a published event can be deactivated. There is no draft: an
 * `unpublished` row is a live event (it only exists on pre-migration data).
 */
export function eventDisplayStatus(row: StatusInput): EventDisplayStatus {
  const status = row.gallery_publish_status ?? "published";
  if (status === "expired") return "expired";
  if (status === "archived") return "archived";
  return row.is_active === false ? "deactivated" : "live";
}

/**
 * "Awaiting photos" is a label on a live event, never a status: the gallery link
 * works and can be shared, there is just nothing in it yet. Every screen that
 * says it asks this.
 */
export function isAwaitingPhotos(row: StatusInput & { media_count?: number | null }): boolean {
  return isLiveEvent(row) && row.media_count === 0;
}

/** What the pill says. */
export const EVENT_STATUS_LABEL: Record<EventDisplayStatus, string> = {
  live: "Live",
  deactivated: "Deactivated",
  archived: "Archived",
  expired: "Expired",
};

/** The pill's hover text. "Live" is about the GALLERY being open to Guests,
 *  never about the event's own date (a future event's gallery can be live). */
export const EVENT_STATUS_HINT: Record<EventDisplayStatus, string> = {
  live: "Gallery is live: Guests with the link can open it",
  deactivated: "Gallery is switched off: Guests cannot open it",
  archived: "Gallery is archived",
  expired: "Gallery has expired",
};

/** The pill's dot colour (a brand token). Deactivated is neutral grey: switched off, not a warning. */
export const EVENT_STATUS_DOT: Record<EventDisplayStatus, string> = {
  live: "var(--color-brand-success)",
  deactivated: "var(--color-brand-muted)",
  archived: "var(--color-brand-muted)",
  expired: "var(--color-brand-muted)",
};

/**
 * The pill's colours (brand tokens), one look for every screen that shows a
 * status. Live is success on success-soft. Deactivated is body text with a
 * muted dot on white. Archived and Expired are muted, on white. A pill on
 * white sits inside a hairline so it still reads on a white card.
 */
export const EVENT_STATUS_PILL: Record<EventDisplayStatus, { fg: string; bg: string; border: string }> = {
  live: { fg: "var(--color-brand-success)", bg: "var(--color-brand-success-soft)", border: "var(--color-brand-success-soft)" },
  deactivated: { fg: "var(--color-brand-body)", bg: "var(--color-brand-surface-raised)", border: "var(--color-brand-border)" },
  archived: { fg: "var(--color-brand-muted)", bg: "var(--color-brand-surface-raised)", border: "var(--color-brand-border)" },
  expired: { fg: "var(--color-brand-muted)", bg: "var(--color-brand-surface-raised)", border: "var(--color-brand-border)" },
};

/** Counts as a live event: published and not switched off. The one rule behind "Total Live Events". */
export function isLiveEvent(row: StatusInput): boolean {
  return eventDisplayStatus(row) === "live";
}

/** The Events page's four filters. */
export type EventsFilter = "all" | "active" | "deactivated" | "archived";

/** Counts per filter, as the list endpoint returns them. */
export type EventsCounts = { all: number; active: number; deactivated: number; archived: number };

/** Which of the three non-"all" filters an event belongs to. */
export function filterOf(row: StatusInput): Exclude<EventsFilter, "all"> {
  const s = eventDisplayStatus(row);
  if (s === "live") return "active";
  if (s === "deactivated") return "deactivated";
  return "archived";
}
