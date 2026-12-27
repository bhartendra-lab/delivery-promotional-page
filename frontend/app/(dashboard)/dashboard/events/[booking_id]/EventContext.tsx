"use client";

import { createContext, useContext } from "react";
import type { AddCoupleContactsResponse, CustomFolder, EventExpiryInput, GalleryProcessingStatus, MediaItem, ServiceType } from "@/lib/types";
import type { ArchiveTier, DeliveryPreferences } from "@/lib/delivery-preferences";
import type { UploadVariant } from "@/lib/r2-upload/compressor";
import type { PhotoCap } from "@/lib/billing-types";
import type { UploadOrigins, ChangeRequest, ChangeRequestType, addCoupleContacts as addCoupleContactsApi, addEventClients as addEventClientsApi } from "@/lib/api";
import type { UploadEngineHook } from "./useUploadEngine";
import type { TabId } from "./EventTabStrip";

/** Synthetic folder id for the "All Media" view (no server folder filter). */
export const ALL_MEDIA_ID = "__all__";

/** Synthetic folder id for the "Liked Media" view (server-side only_liked). */
export const LIKED_MEDIA_ID = "__liked__";

/** Synthetic folder id for Smart Selects' "All downloaded" view (server-side only_downloaded). */
export const DOWNLOADED_MEDIA_ID = "__downloaded__";

/** Which feed the Smart Selects grid shows: guests' likes, or guests' downloads. */
export type SmartFeed = "liked" | "downloaded";

/**
 * Filters for the "Liked Media" folder — narrows to photos liked by a matching
 * audience. All constraints AND-combine (a like counts only if its guest matches
 * every active one). `audience: "all"` and empty arrays mean "no filter".
 */
export type LikedFilters = {
  audience: "all" | "host" | "guest";
  /** Guest teams (delivery-landing-page `guest_types` → guest `guest_sub_type`). */
  subTypes: string[];
  /** Specific guest ids (from get-all-guests). */
  guestIds: string[];
  /** Result ordering. "likes" = most-liked first (default); "recent" = newest first. */
  sort: "likes" | "recent";
};

export const EMPTY_LIKED_FILTERS: LikedFilters = {
  audience: "all",
  subTypes: [],
  guestIds: [],
  sort: "likes",
};

/**
 * Clears the Smart Selects narrowing filters (Host picks / Team / Guests)
 * back to "All liked". Sort is left untouched — it's ordering,
 * not scope. Shaped as a pure `(prev) => next` updater so callers can pass it
 * straight to `setLikedFilters`.
 */
export function resetLikedScope(f: LikedFilters): LikedFilters {
  return { ...f, audience: "all", subTypes: [], guestIds: [] };
}

/**
 * True when any Smart Selects *scope* filter narrows the liked pool (drives
 * the "All liked" reset affordance and the filtered-empty-state copy). Sort
 * is ordering, not scope — it always has a value and never counts as "active"
 * (see the Sort control's own no-Clear behaviour).
 */
export function hasActiveLikedFilters(f: LikedFilters): boolean {
  return f.audience !== "all" || f.subTypes.length > 0 || f.guestIds.length > 0;
}

import type { EventMeta } from "@/lib/event-meta";

export type { EventMeta };

/**
 * Shared state for one event workspace, owned by `EventWorkspace` and consumed
 * by the Media tab (and others). Centralises media/folder data + the upload
 * engine so the engine↔state wiring keeps working regardless of which tab is
 * mounted.
 */
/** SES-01: what the Media view is narrowed to. `label` is what the bar says. */
export type OriginFilter = { kind: "session" | "device"; id: string; label: string };

/** What asked for the upload dialog from outside the Media tab. */
export type UploadRequestSurface = "header" | "link" | "after_failure";
export type UploadRequest = { surface: UploadRequestSurface };

export type EventContextValue = {
  bookingId: string;
  meta: EventMeta;
  /** Loaded media for the active view (All Media or a folder), accumulated by page. */
  media: MediaItem[];
  folders: CustomFolder[];
  setFolders: React.Dispatch<React.SetStateAction<CustomFolder[]>>;
  reload: () => Promise<MediaItem[]>;
  /** Currently selected folder id (or `ALL_MEDIA_ID`). */
  activeFolderId: string;
  /** Switch the active folder — triggers a fresh first-page load for that view. */
  setActiveFolder: (folderId: string) => void;
  /**
   * Display order for the plain Media view (All Media + named folders):
   * "captured" (the default, capture time oldest first, as the gallery shows
   * it), or upload order by `createdAt`, since the upload engine's concurrent, non-sequential
   * uploads mean completion order doesn't reliably match local file order.
   * Independent of the Smart Selects (Liked) view's own `likedFilters.sort`.
   * Persists across folder switches; changing it resets the view to page 1.
   */
  mediaSort: "captured" | "recent" | "oldest";
  setMediaSort: React.Dispatch<React.SetStateAction<"captured" | "recent" | "oldest">>;
  /**
   * SES-01: the plain Media view narrowed to one upload session or one camera
   * (with the folder, if one is chosen). Null = every photo. Changing it resets
   * the view to page 1, like `mediaSort`.
   */
  originFilter: OriginFilter | null;
  setOriginFilter: React.Dispatch<React.SetStateAction<OriginFilter | null>>;
  /** The event's upload sessions and cameras with counts; null until loaded. */
  uploadOrigins: UploadOrigins | null;
  /** Rename a camera for the whole studio ("" clears the name). */
  renameCamera: (deviceId: string, name: string) => Promise<void>;
  /** Per-folder media counts (server-derived), keyed by folder id. */
  folderCounts: Record<string, number>;
  /** Count of liked media in the booking (drives the Smart Selects header). */
  likedCount: number;
  /**
   * Every archive (unwatermarked) quality tier this booking holds — an array,
   * because the tier is chosen per upload run and one event routinely mixes
   * them. Empty when every photo is HD. Server-derived and booking-wide — NOT
   * inferred from `media`, which only holds the active view's loaded pages.
   * Drives which delivery preferences are worth showing and what the archive
   * row is called.
   */
  archiveTiers: ArchiveTier[];
  /**
   * The quality tier this event's LAST upload run used, or null before the
   * first one. Seeds the upload dialog's selector so a studio decides the tier
   * once per event rather than every batch; changing it there asks for
   * confirmation, since mixing tiers leaves the gallery holding two qualities.
   */
  uploadQualityTier: UploadVariant | null;
  /**
   * Upload limit of a pay-per-event event: how many uploads it gets over its
   * life, deleted photos included, and how many it has used.
   * Null for a storage-plan event, which has none. Read with the archive tiers
   * and kept current from the upload engine's create-media responses.
   */
  photoCap: PhotoCap | null;
  /** Re-reads the cap from the server; resolves with the fresh value. */
  refreshPhotoCap: () => Promise<PhotoCap | null>;
  /** Active filters for the Smart Selects (liked) view. */
  likedFilters: LikedFilters;
  /** Update the Smart Selects filters (re-fetches the liked view when it's active). */
  setLikedFilters: React.Dispatch<React.SetStateAction<LikedFilters>>;
  /** The Smart Selects feed in the grid ("All liked" or "All downloaded"). */
  smartFeed: SmartFeed;
  setSmartFeed: React.Dispatch<React.SetStateAction<SmartFeed>>;
  /** "All downloaded" narrowed to these guests: the photos EVERY one of them downloaded. */
  downloadedGuestIds: string[];
  setDownloadedGuestIds: React.Dispatch<React.SetStateAction<string[]>>;
  /** Photos in the booking any guest has downloaded. */
  downloadedCount: number;
  /** Total media in the booking (drives the header + All Media count). */
  totalCount: number;
  /** Total media in the active view (drives the folder's photo count + hasMore). */
  totalForView: number;
  /** True while more pages exist for the active view. */
  hasMore: boolean;
  /** True while a "load more" page request is in flight. */
  loadingMore: boolean;
  /** Append the next page of media for the active view. */
  loadMore: () => void;
  engine: UploadEngineHook;
  /**
   * True while an upload run is genuinely transferring (paused runs unlock).
   * Deliberately narrow: it gates folder mutations (which race
   * `ensureFolders`) and Locate Originals' disk scan — not navigation, not
   * tabs, and not the workspace at large.
   */
  activeLocked: boolean;
  /** Pause the upload, then kick off the storage recalculation for it. */
  pauseUpload: () => void;
  /**
   * True once the first photos have synced. It no longer locks anything: a
   * rename does not change the gallery link any more, and what an event may
   * still change is `meta.nameLocked` / `meta.coverLocked`.
   */
  publishedEver: boolean;
  /** The plan THIS EVENT was created under (not the company's plan today). */
  serviceType: ServiceType | null;
  /** Pay per event: nothing uploaded yet, so the next upload starts the
   *  event's validity. False once it has started, and on a storage plan. */
  validityPending: boolean;
  /**
   * Edit name + type + date from the edit sheet, and, on a storage plan
   * event, its expiry. `eventExpiry` is passed ONLY when the Studio changed
   * it: absent leaves the stored expiry alone.
   */
  saveMeta: (next: {
    name: string;
    type: string;
    eventDate: number | null;
    eventExpiry?: EventExpiryInput;
  }) => Promise<void>;
  /**
   * Persist the event's guest delivery preferences. EVENT-SCOPED: there is one
   * preference set per event, so this covers every photo in the gallery —
   * already-uploaded ones included — and takes effect for guests immediately.
   * Rejects on failure so the caller can keep its dialog open.
   */
  saveDeliveryPreferences: (next: DeliveryPreferences, extra?: { includeBranding?: boolean }) => Promise<void>;
  /**
   * Persist the Guest teams asked after sign-in ("Which team are you in?").
   * `[]` is a real answer (no teams, the step is skipped). Rejects on failure.
   */
  saveGuestTypes: (next: string[]) => Promise<void>;
  /** Mint a fresh family passcode; returns the new code. */
  regenerateFamilyPasscode: () => Promise<string>;
  /**
   * Give a couple event's Bride and/or Groom the WhatsApp number setup left
   * out (Access & Sharing). Updates `meta.clients` from the response; rejects
   * with the server's sentence so the card can show it.
   */
  addCoupleContacts: (body: Parameters<typeof addCoupleContactsApi>[1]) => Promise<AddCoupleContactsResponse>;
  /**
   * Add Clients with WhatsApp numbers after setup, on any event type (Access &
   * Sharing, or the upload dialog). Updates `meta.clients`; rejects with the
   * server's sentence.
   */
  addEventClients: (body: Parameters<typeof addEventClientsApi>[1]) => Promise<AddCoupleContactsResponse>;
  /**
   * Whether the gallery is ready for Guests to find their photos, or still
   * getting ready (the AI reading the photos). Read when the event opens and
   * once after each upload; never polled, so a page refresh is what updates it.
   * Null until the first read (or when it failed).
   */
  galleryStatus: GalleryProcessingStatus | null;
  /** Set the cover from an already-uploaded R2 url, optionally with a focal position. */
  setCoverFromUrl: (url: string, position?: string) => Promise<void>;
  /** Upload a new cover via the engine, then persist it (optionally with a focal position). */
  setCoverFromFile: (file: File, position?: string) => Promise<void>;
  /** Persist the cover focal point (CSS object-position string). */
  setCoverPosition: (position: string) => Promise<void>;
  coverBusy: boolean;
  /** Delete media by id (optimistic removal + reconcile + cover refresh). */
  deleteMediaIds: (ids: string[]) => Promise<void>;
  /**
   * Every media id in the ACTIVE view (folder / liked filters
   * applied), fetched server-side and unpaginated — what "Select all" needs,
   * since the grid only holds the pages scrolled so far.
   */
  selectAllIds: () => Promise<string[]>;
  /** This event's change requests (a locked name or cover), newest first. */
  changeRequests: ChangeRequest[];
  /** Opens the "Request a change" dialog, on the type the studio came from. */
  openChangeRequest: (type: ChangeRequestType) => void;
  /** After a QR is linked to, moved to, or unlinked from this event on the
   *  Share view: updates `meta.qrUniqueId` / `meta.qrImageUrl` in place. */
  setLinkedQr: (qr: { uniqueId: string; imageUrl: string } | null) => void;
  /** The full cover banner at the top of the Media tab is open. */
  coverOpen: boolean;
  /** Open or close it (from the cover thumbnail in the page header). */
  toggleCover: () => void;
  /** Opens the edit event details sheet (name, type, date, expiry). */
  openEdit: () => void;
  /** Set when something outside the Media tab asks for the upload dialog (the page header's Upload, a link), until that tab has taken it. */
  uploadRequest: UploadRequest | null;
  /** The Media tab took the request, so coming back to the tab later does not open the dialog again. */
  uploadRequestTaken: () => void;
  /** Asks for the upload dialog: the Media tab opens it, switching to that tab first when needed. `surface` says what asked, for analytics. */
  requestUpload: (surface: UploadRequestSurface) => void;
  /** The gallery link is switched on for guests (the event is published and not deactivated). */
  galleryLive: boolean;
  /** Opens one of the page's tabs. */
  goToTab: (tab: TabId) => void;
  toast: (msg: string, type?: "success" | "error") => void;
};

const Ctx = createContext<EventContextValue | null>(null);

export const EventProvider = Ctx.Provider;

export function useEvent(): EventContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useEvent must be used within EventProvider");
  return v;
}
