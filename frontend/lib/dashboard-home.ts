/**
 * The Dashboard's pure rules: how the attention list reads (copy, the one
 * action per row, where it goes), how uploads join it, and how the month's
 * numbers are worded. No browser globals, so it is tested.
 *
 * Copy is plain words with no dashes, written for a studio owner at a glance.
 */

import { eventDisplayStatus, isAwaitingPhotos } from "./event-status.ts";

export type AttentionKind = "expiring" | "deactivated" | "missing_number" | "no_photos" | "change_request" | "upload";

/** A row from GET /bookings/dashboard-attention. */
export type ServerAttentionItem =
  | { kind: "expiring"; booking_id: string; name: string; ends_at: number; days_left: number; plan: "pay_per_event" | "storage" }
  | { kind: "deactivated"; booking_id: string; name: string }
  | { kind: "missing_number"; booking_id: string; name: string; roles: ("bride" | "groom")[] }
  | { kind: "no_photos"; booking_id: string; name: string; created_at: number }
  | { kind: "change_request"; booking_id: string; name: string; request_type: "event_name" | "cover_photo" };

export type AttentionResponse = { items: ServerAttentionItem[]; total: number; by_kind: Record<string, number> };

/** An upload the browser is running or has paused (lib/r2-upload registry). */
export type UploadItem = { booking_id: string; name: string; paused: boolean; percent: number };

export type AttentionRow = {
  key: string;
  kind: AttentionKind;
  booking_id: string;
  name: string;
  /** What is wrong, in one short sentence. */
  text: string;
  /** The one action, or null for a status only row. */
  action: { label: string; href: string; /** The step's main job: drawn as the filled button. */ primary?: boolean } | { label: string; reactivate: true } | null;
  /** What closing this row stores on its booking (POST .../dismiss), or null when it cannot be closed (an upload in this browser). */
  dismissKey: string | null;
};

/** Most EVENTS the Dashboard shows until the studio opens "View all", which lists every event in place. */
export const ATTENTION_MAX_ROWS = 6;

/**
 * The order an event's steps run in: the upload happening now, then getting
 * photos in, then the number guests are told on, then the deadline, then
 * the switch, and last a change we are already looking at.
 */
export const STEP_ORDER: readonly AttentionKind[] = ["upload", "no_photos", "missing_number", "expiring", "deactivated", "change_request"];

/** One event in Needs attention, with its steps in STEP_ORDER. */
export type AttentionGroup = {
  key: string;
  booking_id: string;
  name: string;
  steps: AttentionRow[];
  /** Live, or Deactivated when it has a "switched off" step. A fuller reading (the event list) wins where the screen has it. */
  status: "live" | "deactivated";
  /** Live with no photos yet: the link works and can be shared now. */
  awaitingPhotos: boolean;
};

const eventHref = (id: string, query = "") => `/dashboard/events/${encodeURIComponent(id)}${query}`;

const REQUEST_WORDS = { event_name: "the event name", cover_photo: "the cover photo" } as const;

function daysWord(n: number): string {
  if (n <= 0) return "today";
  return n === 1 ? "in 1 day" : `in ${n} days`;
}

/** The key a row is closed by; the server keeps the same list (dashboardHome.service.js attentionDismissKey). */
export function attentionDismissKey(item: ServerAttentionItem): string {
  return item.kind === "change_request" ? `change_request:${item.request_type}` : item.kind;
}

/** Who has no number, in plain words: "either partner" when both are missing, else Partner 1 (bride) or Partner 2 (groom). */
export function missingNumberWho(roles: ("bride" | "groom")[]): string {
  return roles.length === 2 ? "either partner" : roles[0] === "bride" ? "Partner 1" : "Partner 2";
}

export function attentionRowOf(item: ServerAttentionItem): AttentionRow {
  const dismissKey = attentionDismissKey(item);
  const base = { key: `${dismissKey}:${item.booking_id}`, kind: item.kind, booking_id: item.booking_id, name: item.name, dismissKey };
  switch (item.kind) {
    case "expiring":
      return {
        ...base,
        text: `Closes ${daysWord(item.days_left)}`,
        // A pay per event event is extended in a dialog the link opens; a storage plan event's expiry day is changed in Edit event details.
        action: { label: "Extend", href: eventHref(item.booking_id, item.plan === "pay_per_event" ? "?extend=1" : "") },
      };
    case "deactivated":
      return { ...base, text: "Switched off. Guests cannot open it", action: { label: "Reactivate", reactivate: true } };
    case "missing_number": {
      const who = missingNumberWho(item.roles);
      return { ...base, text: `No WhatsApp number for ${who}`, action: { label: "Add number", href: eventHref(item.booking_id, "?tab=access") } };
    }
    case "no_photos":
      return { ...base, text: "No photos yet", action: { label: "Upload photos", href: eventHref(item.booking_id), primary: true } };
    case "change_request":
      return { ...base, text: `Change requested for ${REQUEST_WORDS[item.request_type]}. We are looking at it`, action: null };
  }
}

/** The upload rows for uploads this browser is running. */
export function uploadRowsOf(uploads: UploadItem[]): AttentionRow[] {
  return uploads.map((u) => ({
    key: `upload:${u.booking_id}`,
    kind: "upload",
    booking_id: u.booking_id,
    name: u.name,
    text: u.paused ? `Upload paused at ${Math.round(u.percent)}%` : `Uploading, ${Math.round(u.percent)}% done`,
    action: { label: "Open", href: eventHref(u.booking_id) },
    dismissKey: null,
  }));
}

/**
 * One group per event, in the order the events first appear in `rows` (uploads
 * first, then the server's own urgency order), each with its steps in STEP_ORDER.
 * Pure, and done in the browser: the server still sends one row per step.
 */
export function groupAttention(rows: AttentionRow[]): AttentionGroup[] {
  const byEvent = new Map<string, AttentionRow[]>();
  for (const row of rows) {
    const list = byEvent.get(row.booking_id);
    if (list) list.push(row);
    else byEvent.set(row.booking_id, [row]);
  }
  const rank = (k: AttentionKind) => STEP_ORDER.indexOf(k);
  return [...byEvent.entries()].map(([booking_id, list]) => {
    // Array.sort is stable: two steps of the same kind (two change requests) keep the server's order.
    const steps = [...list].sort((a, b) => rank(a.kind) - rank(b.kind));
    return {
      key: `event:${booking_id}`,
      booking_id,
      name: steps[0].name,
      steps,
      status: steps.some((s) => s.kind === "deactivated") ? "deactivated" : "live",
      awaitingPhotos: steps.some((s) => s.kind === "no_photos"),
    };
  });
}

/**
 * Uploads first (they are happening now), then the server's rows, grouped by
 * event and cut to `max` EVENTS (not steps). Returns the groups and how many
 * events were left out. `serverTotal` is the server's count of rows, which can
 * exceed the rows it sent; the rows it did not send are counted as one event each.
 */
export function mergeAttention(
  server: ServerAttentionItem[],
  uploads: UploadItem[],
  max = ATTENTION_MAX_ROWS,
  serverTotal = server.length,
): { groups: AttentionGroup[]; hidden: number } {
  const groups = groupAttention([...uploadRowsOf(uploads), ...server.map(attentionRowOf)]);
  const unsent = Math.max(0, serverTotal - server.length);
  const shown = Math.min(groups.length, max);
  return { groups: groups.slice(0, max), hidden: groups.length - shown + unsent };
}

/**
 * A group read against the event's own record where the screen has it (the
 * event list): its real status, and whether it has no photos. Without the
 * record the group's own steps decide, as before.
 */
export function withEventReading(
  group: AttentionGroup,
  event: { gallery_publish_status?: string | null; is_active?: boolean | null; media_count?: number | null } | null | undefined,
): AttentionGroup {
  if (!event) return group;
  return {
    ...group,
    status: eventDisplayStatus(event) === "deactivated" ? "deactivated" : "live",
    awaitingPhotos: group.awaitingPhotos || isAwaitingPhotos(event),
  };
}

/** "2 things left" for an event with more than one step; null for a single step. */
export function groupSummary(group: AttentionGroup): string | null {
  const n = group.steps.length;
  if (n < 2) return null;
  const base = `${n} things left`;
  return group.status === "live" && group.awaitingPhotos ? `${base} · link is live, you can share it now` : base;
}

/** The section label: "Needs attention · 3 events". */
export function attentionTitle(eventCount: number): string {
  return `Needs attention · ${eventCount} ${eventCount === 1 ? "event" : "events"}`;
}

/** The month's tiles, as the server sends them from the all time update on. */
export type MonthStat = { total: number; month: number };
/** Review taps carry a date from the update on; `month_tracked` is false until the first dated tap. */
export type ReviewTapStat = { total: number; month: number; month_tracked: boolean };
/** The shape before the all time update: this month and last month only. Still understood, until the backend is deployed. */
export type LegacyMonthStat = { value: number; previous?: number | null; change?: number | null };

export type MonthStatsResponse = {
  month_start: number;
  views: MonthStat | LegacyMonthStat;
  leads: MonthStat | LegacyMonthStat;
  whatsapp_free: MonthStat | LegacyMonthStat;
  review_taps: ReviewTapStat | LegacyMonthStat;
};

export type MonthTile = {
  key: "views" | "leads" | "whatsapp_free" | "review_taps";
  label: string;
  /** The all time number (the big one), or null when the response has none (an older backend). */
  total: number | null;
  /** This month so far, or null when it is not available (review taps before any dated tap, or an older backend). */
  month: number | null;
  /** Words after "N this month" (WhatsApp is always free). */
  suffix: string;
};

const isNew = (s: MonthStat | ReviewTapStat | LegacyMonthStat): s is MonthStat | ReviewTapStat => "total" in s;

/**
 * The four tiles, in the order shown. Each is the all time total with this
 * month under it. An older backend sends this month only (`value`): that
 * becomes the month figure and the total is hidden. Its review taps were all
 * time (they had no date), so they become the total with no monthly count.
 */
export function monthTiles(stats: MonthStatsResponse): MonthTile[] {
  const tile = (key: MonthTile["key"], label: string, s: MonthStat | LegacyMonthStat, suffix = ""): MonthTile =>
    isNew(s) ? { key, label, total: s.total, month: s.month, suffix } : { key, label, total: null, month: s.value, suffix };
  const taps = stats.review_taps;
  const review: MonthTile = isNew(taps)
    ? { key: "review_taps", label: "Google review taps", total: taps.total, month: "month_tracked" in taps && taps.month_tracked ? taps.month : null, suffix: "" }
    : { key: "review_taps", label: "Google review taps", total: taps.value, month: null, suffix: "" };
  return [
    tile("views", "Gallery views", stats.views),
    tile("leads", "Guest contacts", stats.leads),
    tile("whatsapp_free", "WhatsApp messages sent", stats.whatsapp_free, " · always free"),
    review,
  ];
}

/** The line under the big number: the count to bold and the words after it. `count` is null when the line is words only. */
export function monthLine(t: MonthTile): { count: string | null; rest: string } {
  if (t.month === null) {
    return { count: null, rest: t.key === "review_taps" ? "Monthly count starts this month" : "This month so far" };
  }
  // An older backend sent no total: the big number already is this month, so the line does not repeat it.
  if (t.total === null) return { count: null, rest: "This month so far" };
  return { count: t.month.toLocaleString("en-IN"), rest: ` this month${t.suffix}` };
}

/** The big number: the all time total, or this month's figure when the backend sent no total. Null when neither exists. */
export function bigNumber(t: MonthTile): number | null {
  return t.total ?? t.month;
}

/** "Tuesday, 8 December": today's date under the Dashboard title, on the India calendar day. */
export function todayLabel(now: Date = new Date()): string {
  return now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
}
