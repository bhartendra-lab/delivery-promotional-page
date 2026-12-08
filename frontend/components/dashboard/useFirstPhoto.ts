"use client";

import { useEffect, useState } from "react";
import { getMedia } from "@/lib/api";

/** Answers already found this visit (a booking id to its first photo, or null for none), so
 *  re-rendering a card or flipping a filter never asks twice. */
const found = new Map<string, string | null>();

/**
 * The first photo of an event, for a card with no cover of its own. Only asks
 * when there is something to find: no cover, and at least one photo. It reads
 * one item from the gallery's own media list (the same order the gallery
 * shows, first by capture time), takes its thumbnail when it has one, and
 * skips a video with no thumbnail. Null while loading, or when there is none.
 */
export function useFirstPhoto(bookingId: string, opts: { hasCover: boolean; mediaCount: number }): string | null {
  const wanted = !opts.hasCover && opts.mediaCount > 0;
  const [url, setUrl] = useState<string | null>(() => (wanted ? (found.get(bookingId) ?? null) : null));

  useEffect(() => {
    if (!wanted) return;
    if (found.has(bookingId)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- adopts the answer cached by an earlier card
      setUrl(found.get(bookingId) ?? null);
      return;
    }
    let cancelled = false;
    getMedia(bookingId, { limit: 1, sort: "captured" })
      .then((res) => {
        const m = res.media.find((x) => x.type === "image" || x.thumbnail_url);
        const src = m ? m.thumbnail_url || m.url : null;
        found.set(bookingId, src);
        if (!cancelled) setUrl(src);
      })
      .catch(() => {
        // A cover is only decoration: leave the placeholder rather than show an error.
      });
    return () => {
      cancelled = true;
    };
  }, [bookingId, wanted]);

  return wanted ? url : null;
}
