/** The tabs of the event page a link may open. Smart Selects has its own link (lib/notifications). */
export const DEEP_LINK_TABS = ["media", "gallery", "access"] as const;
export type DeepLinkTab = (typeof DEEP_LINK_TABS)[number];

/**
 * What an event page link asks for: `?tab=access` opens that tab, `?upload=1`
 * opens the upload dialog. Anything else (including `?tab=smart`, which has its
 * own reader) asks for nothing.
 */
export function eventDeepLink(search: string): { tab: DeepLinkTab | null; upload: boolean } {
  const p = new URLSearchParams(search);
  const tab = p.get("tab");
  return {
    tab: (DEEP_LINK_TABS as readonly string[]).includes(tab ?? "") ? (tab as DeepLinkTab) : null,
    upload: p.get("upload") === "1",
  };
}

/** The same address without the parameters eventDeepLink read, everything else kept. */
export function withoutEventDeepLink(href: string): string {
  const url = new URL(href);
  if (eventDeepLink(url.search).tab) url.searchParams.delete("tab");
  url.searchParams.delete("upload");
  return `${url.pathname}${url.search}${url.hash}`;
}
