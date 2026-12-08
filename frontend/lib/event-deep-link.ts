/** The tabs of the event page a link may open. Smart Selects has its own link (lib/notifications). */
export const DEEP_LINK_TABS = ["media", "gallery", "access"] as const;
export type DeepLinkTab = (typeof DEEP_LINK_TABS)[number];

/** The part of the Access and sharing tab a link may open: `?tab=access&section=guests`. */
export type DeepLinkSection = "guests";

/**
 * What an event page link asks for: `?tab=access` opens that tab (with
 * `&section=guests`, its Guests section), `?upload=1` opens the upload dialog.
 * Anything else (including `?tab=smart`, which has its own reader) asks for
 * nothing. A section without `tab=access` asks for nothing.
 */
export function eventDeepLink(search: string): { tab: DeepLinkTab | null; upload: boolean; section: DeepLinkSection | null } {
  const p = new URLSearchParams(search);
  const tab = p.get("tab");
  const known = (DEEP_LINK_TABS as readonly string[]).includes(tab ?? "") ? (tab as DeepLinkTab) : null;
  return {
    tab: known,
    upload: p.get("upload") === "1",
    section: known === "access" && p.get("section") === "guests" ? "guests" : null,
  };
}

/** The same address without the parameters eventDeepLink read, everything else kept. */
export function withoutEventDeepLink(href: string): string {
  const url = new URL(href);
  const read = eventDeepLink(url.search);
  if (read.tab) url.searchParams.delete("tab");
  if (read.section) url.searchParams.delete("section");
  url.searchParams.delete("upload");
  return `${url.pathname}${url.search}${url.hash}`;
}
