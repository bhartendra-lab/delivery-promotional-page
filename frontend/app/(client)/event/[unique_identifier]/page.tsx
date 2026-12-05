import type { Metadata } from "next";
import { headers } from "next/headers";
import { getDeliveryLandingPageByUniqueIdentifier, getLinkPreview, type LinkPreview } from "@/lib/api";
import { normalizeDeliveryPreferences } from "@/lib/delivery-preferences";
import { EventExperience } from "./EventExperience";

/** Fallback origin when the request host can't be read. */
const FALLBACK_SITE_URL = process.env.NEXT_PUBLIC_BASE_URL ?? "https://deliver.vyavasth.in";

/**
 * The origin this gallery was actually opened on — the studio's custom domain
 * when that is how the guest arrived, ours otherwise.
 *
 * `metadataBase` resolves the relative `openGraph.url` below, so a fixed
 * NEXT_PUBLIC_BASE_URL meant every link preview of a studio-branded gallery
 * advertised `deliver.vyavasth.in` in its og:url — on WhatsApp, iMessage,
 * Slack, exactly where the studio's own domain matters most. Reading the host
 * makes the preview match the link that was shared.
 *
 * This route is already dynamic, so `headers()` costs no static rendering.
 */
async function requestOrigin(): Promise<string> {
  try {
    const host = (await headers()).get("host");
    if (!host) return FALLBACK_SITE_URL;
    // Cloudflare terminates TLS for every custom hostname it serves, so
    // anything that is not local dev is https.
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    return `${isLocal ? "http" : "https"}://${host}`;
  } catch {
    return FALLBACK_SITE_URL;
  }
}

/**
 * Shared link-preview blurb — explains the face-scan gallery flow.
 *
 * Also the fallback when the event can't be fetched at all: face search is on
 * for the overwhelming majority of galleries, and this is the more inviting of
 * the two lines to guess with.
 */
const LINK_PREVIEW_DESCRIPTION =
  "Upload your selfie and our AI will find all your photos from this event.";

/** …and for an event whose Studio has switched face search off. Promising a
 *  selfie search that gallery doesn't do would be wrong in the one place a
 *  Guest reads before deciding to tap: WhatsApp's preview card. */
const LINK_PREVIEW_DESCRIPTION_NO_FACE_SEARCH =
  "Sign in to see the photos from this event.";

/**
 * The preview endpoint, tried twice, then the full landing page. A preview
 * built from a failed fetch has no picture, and WhatsApp remembers it.
 */
async function fetchPreview(uniqueIdentifier: string): Promise<LinkPreview> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return (await getLinkPreview(uniqueIdentifier)).preview;
    } catch {
      /* try again, then fall back */
    }
  }
  const { deliveryLandingPage: event } = await getDeliveryLandingPageByUniqueIdentifier(uniqueIdentifier);
  const branded = event.include_company_branding === true;
  const url = event.background_image || (branded ? event.company_logo : undefined);
  return {
    event_name: event.event_name ?? "",
    studio_name: branded ? (event.company_name ?? "") : "",
    // The registry module is plain TypeScript with no client-only imports, so
    // normalising here on the server is safe, and necessary: the endpoint
    // projects `delivery_preferences` raw.
    face_search_enabled: normalizeDeliveryPreferences(event.delivery_preferences).face_search_enabled,
    image: url ? { url } : null,
  };
}

/**
 * Server-rendered link-preview metadata for shared gallery URLs.
 *
 * Non-JS crawlers (WhatsApp, iMessage, Slack, etc.) read these tags from the
 * initial HTML. Studio branding only surfaces when the studio enabled
 * `include_company_branding`.
 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ unique_identifier: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  let { unique_identifier } = await params;
  unique_identifier = decodeURIComponent(unique_identifier);

  const siteUrl = await requestOrigin();
  const { v } = await searchParams;
  const version = typeof v === "string" ? `?v=${encodeURIComponent(v)}` : "";

  try {
    const preview = await fetchPreview(unique_identifier);

    const studio = preview.studio_name.trim();
    const eventName = preview.event_name.trim() || "Your Gallery";

    const title = studio ? `${eventName} · ${studio}` : eventName;
    const description = preview.face_search_enabled ? LINK_PREVIEW_DESCRIPTION : LINK_PREVIEW_DESCRIPTION_NO_FACE_SEARCH;
    const image = preview.image;

    return {
      title,
      description,
      metadataBase: new URL(siteUrl),
      // Chrome must not offer/auto-apply translation here — translating the page
      // re-parents text nodes and crashes React's next structural commit. See
      // the `translate="no"` note in app/(client)/layout.tsx.
      other: { google: "notranslate" },
      openGraph: {
        type: "website",
        title,
        description,
        siteName: studio || "Vyavasth",
        url: `/event/${encodeURIComponent(unique_identifier)}${version}`,
        images: image ? [{ ...image, alt: title }] : undefined,
      },
      twitter: {
        card: image ? "summary_large_image" : "summary",
        title,
        description,
        images: image ? [image.url] : undefined,
      },
    };
  } catch {
    // Bad slug or backend hiccup — fall back to neutral, non-leaky defaults.
    return {
      title: "Your Gallery",
      description: LINK_PREVIEW_DESCRIPTION,
      other: { google: "notranslate" },
    };
  }
}

/**
 * Guest-facing client gallery — `/event/<unique_identifier>`.
 *
 * The live, authenticated gallery experience: animated loader → Google sign-in →
 * face scan → themed lounge + gallery. Event data is fetched client-side so the
 * brand loader can animate while it resolves; a bad slug renders not-found.
 */
export default async function EventPage({
  params,
}: {
  params: Promise<{ unique_identifier: string }>;
}) {
  let { unique_identifier } = await params;
  unique_identifier = decodeURIComponent(unique_identifier);
  return <EventExperience uniqueIdentifier={unique_identifier} />;
}
