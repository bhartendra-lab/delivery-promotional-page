/**
 * "Are my photos all in yet?" for the Guest gallery.
 *
 * A photo shows in the gallery as soon as it is uploaded, but face search can
 * only find a Guest in it once it has been scanned, which can be many minutes
 * later. So a Guest who opens My Photos early is shown the photos found SO FAR.
 * These are the rules for saying that honestly, and for searching again without
 * the Guest having to know they should.
 *
 * The backend answers it on `get-guest-session?include=photo_scan` and decides
 * itself whether the last search is out of date, so nothing here compares
 * clocks. No I/O: tested directly (photo-scan.test.ts).
 */

export type PhotoScan = {
  /** Photos are still being scanned or grouped, or everything is in. */
  state: "processing" | "ready";
  /** The event was regrouped since this Guest's last search: search again. */
  search_stale: boolean;
};

/** How often an open, visible gallery asks again while photos are scanned. */
export const SCAN_CHECK_MS = 60_000;

/** A Guest coming back to the tab while photos are still being scanned gets a
 *  fresh search, at most this often. */
export const RETURN_SEARCH_MS = 2 * 60_000;

/** Adds the scan status to a session read, beside whatever it already asks. */
export function withPhotoScan(query?: string): string {
  const params = new URLSearchParams(query ?? "");
  const include = params.get("include");
  params.set("include", include ? `${include},photo_scan` : "photo_scan");
  return `?${params.toString()}`;
}

/** Shape-checked. Null for an older backend, which sends no block. */
export function parsePhotoScan(raw: unknown): PhotoScan | null {
  const block = raw as Partial<PhotoScan> | null | undefined;
  if (!block || (block.state !== "processing" && block.state !== "ready")) return null;
  return { state: block.state, search_stale: block.search_stale === true };
}

/**
 * Whether to search again now.
 *
 * Out of date: always. Still being scanned: only when the Guest has just come
 * back to the page, because a search is real work for the server and the
 * photos scanned since are worth it only to somebody looking.
 */
export function shouldSearchAgain(
  scan: PhotoScan | null,
  { returned, sinceLastSearchMs }: { returned: boolean; sinceLastSearchMs: number },
): boolean {
  if (!scan) return false;
  if (scan.search_stale) return true;
  return scan.state === "processing" && returned && sinceLastSearchMs >= RETURN_SEARCH_MS;
}

/** How many of a new search's photos the Guest is not being shown yet. */
export function newPhotoCount(shown: readonly string[], found: readonly string[]): number {
  const have = new Set(shown);
  return found.reduce((n, id) => (have.has(id) ? n : n + 1), 0);
}

/** "56 more photos of you", or "56 photos of you" when none were found before. */
export function foundLabel(count: number, shownCount: number): string {
  const photos = count === 1 ? "photo" : "photos";
  return `${count.toLocaleString("en-IN")} ${shownCount > 0 ? "more " : ""}${photos} of you`;
}
