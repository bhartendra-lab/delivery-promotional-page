"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { galleryUrlFor } from "@/lib/gallery-url";
import { guestInvite } from "@/lib/guest-invite";
import { withPreviewVersion } from "@/lib/preview-version";
import { readShareLang } from "@/lib/share-lang-store";
import { VYAVASTH_BASE_URL } from "@/lib/site-url";
import { useCompany } from "@/lib/useCompany";

/** The few fields of an event the share buttons need. A Booking from the list has them all. */
export type ShareableEvent = {
  name: string;
  unique_identifier?: string | null;
  background_image?: string | null;
};

/**
 * Copy link and Share on WhatsApp for one event, built the way the event's
 * Share tab builds them: the gallery URL from the COMPANY (a studio on its own
 * domain copies that domain, see lib/gallery-url), with the cover version
 * added so link previews stay fresh, and the studio's own invite text in the
 * language it last picked. Every card, row and header that has a Copy link or
 * a WhatsApp button uses this one, so there is a single way a link is made.
 *
 * `url` is null for an event with no gallery link yet; hide the buttons then
 * rather than hand out a broken URL.
 */
export function useGalleryShare(event: ShareableEvent, opts: { faceSearchOn?: boolean } = {}) {
  const company = useCompany();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const galleryUrl = galleryUrlFor(company, event.unique_identifier ?? undefined, VYAVASTH_BASE_URL);
  const url = galleryUrl ? withPreviewVersion(galleryUrl, event.background_image) : null;

  /** Resolves true when the link is on the clipboard, false when it could not be copied. */
  const copy = useCallback(async (): Promise<boolean> => {
    if (!url) return false;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
      return true;
    } catch {
      /* clipboard may be unavailable */
      return false;
    }
  }, [url]);

  const sendWhatsApp = useCallback(() => {
    if (!url) return;
    const text = guestInvite({
      templates: company?.guest_message_templates,
      eventName: event.name,
      url,
      // Where the caller does not know whether face search is on, the sign-in wording is true of every gallery.
      faceSearchOn: opts.faceSearchOn ?? false,
      lang: readShareLang(),
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }, [url, company, event.name, opts.faceSearchOn]);

  return { url, copied, copy, sendWhatsApp };
}
