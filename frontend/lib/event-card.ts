import { isAwaitingPhotos } from "./event-status.ts";

/** "75 events · 13 live", built from the Events page's company-wide counts. Null until they are known. */
export function eventsSubtitle(counts: { all: number; active: number } | undefined | null): string | null {
  if (!counts) return null;
  const events = `${counts.all.toLocaleString("en-IN")} ${counts.all === 1 ? "event" : "events"}`;
  return counts.all === 0 ? events : `${events} · ${counts.active.toLocaleString("en-IN")} live`;
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

type MetaRow = {
  event?: string;
  /** Pre formatted date, empty when the event has none. */
  dateText?: string;
  media_count?: number;
  folder_count?: number;
  gallery_publish_status?: string;
  is_active?: boolean;
};

/**
 * The card's one meta line, as parts to join with " · ":
 *   no date:  "Wedding · 46 photos in 2 folders"
 *   dated:    "Wedding · 9 Oct 2026 · 120 photos"
 * An event with nothing uploaded ends in "Awaiting photos" (flagged, so the
 * card can set it in warning bold) instead of a count.
 */
export function eventMetaParts(row: MetaRow): { parts: string[]; awaiting: boolean } {
  const parts: string[] = [];
  if (row.event) parts.push(String(row.event));
  if (row.dateText) parts.push(row.dateText);
  const awaiting = isAwaitingPhotos(row);
  if (!awaiting) {
    const photos = plural(row.media_count ?? 0, "photo");
    const folders = row.folder_count ?? 0;
    parts.push(!row.dateText && folders > 0 ? `${photos} in ${plural(folders, "folder")}` : photos);
  }
  return { parts, awaiting };
}
