"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  archiveBooking,
  clearBookingData,
  deleteMedia,
  getBookingById,
  getArchiveTiers,
  getMedia,
  getMediaIdsForView,
  getUploadOrigins,
  recalculateStudioStorage,
  renameUploadDevice,
  regenerateFamilyPasscode,
  addCoupleContacts,
  addEventClients,
  getProcessingStatus,
  restoreBooking,
  updateBooking,
  editLockCodeOf,
  updateGalleryActivationStatus,
  type MediaViewOptions,
  type UpdateBookingInput,
  type UploadOrigins, getChangeRequests, type ChangeRequest, type ChangeRequestType } from "@/lib/api";
import type {
  CustomFolder,
  EventExpiryInput,
  GalleryProcessingStatus,
  GalleryPublishStatus,
  MediaItem,
} from "@/lib/types";
import { savableEventType } from "@/lib/event-type";
import { RESTORED_WITH_EXPIRY_RESET, createdEventNoticeKey } from "@/lib/event-clients";
import { OPEN_COLLECTION_EVENT, smartDeepLink, withoutDeepLink, type OpenCollectionDetail } from "@/lib/notifications";
import {
  DELIVERY_PREFERENCE_DEFAULTS,
  type ArchiveTier,
  type DeliveryPreferences,
} from "@/lib/delivery-preferences";
import type { UploadVariant } from "@/lib/r2-upload/compressor";
import { setBookingName } from "@/lib/r2-upload/registry";
import { useChrome } from "@/components/dashboard/ChromeContext";
import { useUploadEngine } from "./useUploadEngine";
import type { PhotoCap } from "@/lib/billing-types";
import { formatValidityDate } from "@/lib/event-validity";
import { ExtendValidityModal } from "@/components/billing/ExtendValidityModal";
import {
  EventProvider,
  ALL_MEDIA_ID,
  LIKED_MEDIA_ID,
  DOWNLOADED_MEDIA_ID,
  type SmartFeed,
  EMPTY_LIKED_FILTERS,
  type EventMeta,
  type LikedFilters,
  type OriginFilter,
  type UploadRequest,
  type UploadRequestSurface,
} from "./EventContext";
import { EventTabStrip, type TabId } from "./EventTabStrip";
import { LivePill, type LivePillValidity } from "./LivePill";
import {
  DEFAULT_PUB,
  computePillState,
  normalizeMeta,
  normalizePublish,
  normalizeValidity,
  normalizePendingValidity,
  type PublishInfo,
  type ValidityInfo,
  type PendingValidityInfo,
} from "@/lib/event-meta";
import { TypeConfirmModal } from "./TypeConfirmModal";
import { IconArchive, IconLock } from "./icons";
import { UploadSuccessModal } from "./UploadSuccessModal";
import { UploadFailedModal } from "./UploadFailedModal";
import { listByBooking } from "@/lib/r2-upload/state";
import { savedSince, uploadFailureEvents, uploadFailureOf, type UploadFailure } from "@/lib/upload-failure";
import { GalleryStatusChip } from "./GalleryStatusChip";
import { galleryGettingReady } from "@/lib/gallery-processing";
import { trackEvent } from "@/lib/analytics";
import { photoCountBucket } from "@/lib/analytics-params";
import { RequestChangeDialog } from "./RequestChangeDialog";
import { MediaTab, EditMetaSheet } from "./MediaTab";
import { EventPageHeader } from "./EventPageHeader";
import { decisionLine, requestChip } from "@/lib/change-request";
import { eventDeepLink, withoutEventDeepLink } from "@/lib/event-deep-link";
import { getExpiryWarning } from "@/components/dashboard/shared";
import { isStorageBasedPlan } from "@/lib/types";
import { SmartSelectsTab } from "./SmartSelectsTab";
import { GalleryDesignTab } from "./GalleryDesignTab";
import { AccessSharingTab } from "./AccessSharingTab";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";


// Media grid loads one page on first paint and one more each scroll-to-end.
const PAGE_SIZE = 100;


export function EventWorkspace({ bookingId }: { bookingId: string }) {
  const [meta, setMeta] = useState<EventMeta | null>(null);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [folders, setFolders] = useState<CustomFolder[]>([]);
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>({});
  const [likedCount, setLikedCount] = useState(0); // liked media in the booking
  /**
   * EVERY archive quality tier this booking holds — an array, because the tier
   * is chosen per upload run, so one event routinely mixes original files
   * with 4K. Empty when every photo is HD. Booking-wide and
   * server-derived (not inferred from the loaded page, which only covers the
   * active view), so the Preferences panel can name the archive download row
   * after what the event actually has — and hide it when there is nothing
   * unwatermarked to govern.
   */
  const [archiveTiers, setArchiveTiers] = useState<ArchiveTier[]>([]);
  /** The quality tier this event's last upload run used — seeds the upload
   *  dialog so the studio picks once per event. Null until the first upload. */
  const [uploadQualityTier, setUploadQualityTier] = useState<UploadVariant | null>(null);
  // The event's photo cap as last read from archive-tiers; null when uncapped.
  const [fetchedPhotoCap, setFetchedPhotoCap] = useState<PhotoCap | null>(null);
  // Read by deleteMediaIds without making it re-create on every cap change.
  const fetchedPhotoCapRef = useRef(fetchedPhotoCap);
  useEffect(() => {
    fetchedPhotoCapRef.current = fetchedPhotoCap;
  });
  const [likedFilters, setLikedFilters] = useState<LikedFilters>(EMPTY_LIKED_FILTERS);
  // Smart Selects: the liked feed or the downloaded feed, and who downloaded.
  const [smartFeed, setSmartFeed] = useState<SmartFeed>("liked");
  const [downloadedGuestIds, setDownloadedGuestIds] = useState<string[]>([]);
  const [downloadedCount, setDownloadedCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0); // all media in the booking
  const [totalForView, setTotalForView] = useState(0); // media in the active view
  const [activeFolderId, setActiveFolderId] = useState<string>(ALL_MEDIA_ID);
  // Manual display-order override for the plain Media view (see `mediaSort` doc
  // in EventContext). Shared across folders, not per-folder.
  // Default "captured": the gallery's own order (capture time, oldest first).
  const [mediaSort, setMediaSort] = useState<"captured" | "recent" | "oldest">("captured");
  // SES-01: narrow the plain Media view to one upload session or one camera
  // (see `originFilter` in EventContext). Null = every photo.
  const [originFilter, setOriginFilter] = useState<OriginFilter | null>(null);
  // The Filter lists: the event's sessions and cameras with counts.
  const [uploadOrigins, setUploadOrigins] = useState<UploadOrigins | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>("media");
  // The page header's cover thumbnail, edit pencil and Upload act on the Media tab
  // and the edit sheet, so their state lives up here with the header.
  const [coverOpen, setCoverOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [uploadRequest, setUploadRequest] = useState<UploadRequest | null>(null);
  const [pub, setPub] = useState<PublishInfo>(DEFAULT_PUB);
  // Pay per event validity, and whether the extend dialog is open. The ref
  // holds the freshest answer for the dialog's confirmation poll, which reads
  // it straight after a reload, before the state has committed.
  const [validity, setValidity] = useState<ValidityInfo | null>(null);
  const validityRef = useRef<ValidityInfo | null>(null);
  // Nothing uploaded yet: the validity has not started (null once it has).
  const [pendingValidity, setPendingValidity] = useState<PendingValidityInfo | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  /** Set when an upload run completes: opens the "Your gallery is live" dialog. */
  const [banner, setBanner] = useState<{ count: number; failure: UploadFailure | null } | null>(null);
  // The last upload ended and none of its photos reached the gallery.
  const [uploadFailure, setUploadFailure] = useState<UploadFailure | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  // Requests to change a locked event name or cover, and the dialog to make one.
  const [changeRequests, setChangeRequests] = useState<ChangeRequest[]>([]);
  const [requestDialog, setRequestDialog] = useState<ChangeRequestType | null>(null);
  const [toastMsg, setToastMsg] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // The backend now keeps the storage meter current incrementally — create-media
  // $incs the bytes it just recorded and delete-media gives them back — so an
  // upload transition only needs to RE-READ the figure, not re-walk R2 to
  // rebuild it. `refreshDlpUsage` is one small indexed read; the full
  // ListObjectsV2 re-walk (settleStorage) is now reserved for cancel, the one
  // transition that can leave bytes on R2 the backend never recorded — see
  // ActiveUploadsIndicator.
  const { refreshDlpUsage } = useChrome();

  const engine = useUploadEngine(bookingId);
  // The engine hears the cap on every create-media response, so during a run
  // its figure is the fresher one. The photo count is not read from either:
  // the page's own `totalCount` is the live count of what is in the event.
  //
  // Both figures only ever grow: capacity is only added, and uploads used
  // count deleted photos too. So the one that knows the higher cap wins, and
  // on the same cap the one that knows the higher `used` (the engine keeps its
  // last value after a run, and would otherwise hide capacity bought, or
  // uploads used, since).
  const enginePhotoCap = engine.progress.photoCap;
  const photoCap =
    enginePhotoCap && fetchedPhotoCap
      ? enginePhotoCap.cap > fetchedPhotoCap.cap ||
        (enginePhotoCap.cap === fetchedPhotoCap.cap && enginePhotoCap.used >= fetchedPhotoCap.used)
        ? enginePhotoCap
        : fetchedPhotoCap
      : (enginePhotoCap ?? fetchedPhotoCap);

  // Pause needs its own trigger point — unlike cancel/completion it never
  // flips `isUploading` false, so it doesn't pass through the run-completion
  // effect below. The pause itself is instant; the storage number catches up
  // quietly behind it.
  const pauseUpload = useCallback(() => {
    engine.pause();
    // Pause drains pending metadata, so every uploaded byte is already recorded
    // and counted — just re-read the number.
    void refreshDlpUsage();
  }, [engine, refreshDlpUsage]);

  // The view the media grid is loading. The Smart Selects tab shows the liked
  // feed; every other tab shows the Media tab's active folder. This decouples the
  // liked view from the Media sidebar (it's now its own top-level section).
  const viewId =
    activeTab === "smart" ? (smartFeed === "downloaded" ? DOWNLOADED_MEDIA_ID : LIKED_MEDIA_ID) : activeFolderId;

  // Refs so async handlers/effects read the latest values without re-binding.
  const metaRef = useRef<EventMeta | null>(meta);
  const pubRef = useRef(pub);
  const mediaRef = useRef(media);
  const activeFolderIdRef = useRef(activeFolderId);
  const activeTabRef = useRef(activeTab);
  const viewIdRef = useRef(viewId);
  const totalForViewRef = useRef(totalForView);
  const totalCountRef = useRef(totalCount);
  const likedFiltersRef = useRef(likedFilters);
  const downloadedGuestIdsRef = useRef(downloadedGuestIds);
  const mediaSortRef = useRef(mediaSort);
  const originFilterRef = useRef(originFilter);
  const loadingMoreRef = useRef(false);
  useEffect(() => {
    metaRef.current = meta;
    pubRef.current = pub;
    mediaRef.current = media;
    activeFolderIdRef.current = activeFolderId;
    activeTabRef.current = activeTab;
    viewIdRef.current = viewId;
    totalForViewRef.current = totalForView;
    mediaSortRef.current = mediaSort;
    originFilterRef.current = originFilter;
    totalCountRef.current = totalCount;
    likedFiltersRef.current = likedFilters;
    downloadedGuestIdsRef.current = downloadedGuestIds;
  });

  const toast = useCallback(
    (msg: string, type: "success" | "error" = "success") => setToastMsg({ message: msg, type }),
    [],
  );
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  // An event that was created a moment ago says ONCE what happened to its
  // WhatsApp invitations. The create modal leaves the sentence in
  // sessionStorage; it is read and removed here, so a refresh (or coming back
  // to the event later) cannot replay it.
  useEffect(() => {
    let notice: string | null = null;
    try {
      const key = createdEventNoticeKey(bookingId);
      notice = sessionStorage.getItem(key);
      if (notice) sessionStorage.removeItem(key);
    } catch {
      /* storage unavailable: nothing to show */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of a sessionStorage hand-off from the create modal, on mount
    if (notice) toast(notice);
  }, [bookingId, toast]);

  /* ── data load ──────────────────────────────────────────────── */

  // The filters that define a view. ALL_MEDIA_ID → no folder filter;
  // LIKED_MEDIA_ID → the liked feed (most-liked first) with the active
  // who-filters (read via ref so paging/reloads/select-all always use the
  // latest selection). Shared by the paged read and "Select all" so the two
  // can't disagree about what the view contains.
  const viewOptions = useCallback((folderId: string): MediaViewOptions => {
    if (folderId === DOWNLOADED_MEDIA_ID) {
      return { onlyDownloaded: true, downloadedGuestIds: downloadedGuestIdsRef.current };
    }
    if (folderId === LIKED_MEDIA_ID) {
      const f = likedFiltersRef.current;
      return {
        onlyLiked: true,
        sort: f.sort,
        likedGuestType: f.audience === "all" ? undefined : f.audience,
        likedGuestSubTypes: f.subTypes,
        likedGuestIds: f.guestIds,
      };
    }
    const origin = originFilterRef.current;
    return {
      customFolderId: folderId === ALL_MEDIA_ID ? undefined : folderId,
      sort: mediaSortRef.current === "recent" ? undefined : mediaSortRef.current,
      // SES-01. Part of the view, so paging, reloads and Select all (and so a
      // filtered delete) all see exactly the photos the grid shows.
      ...(origin?.kind === "session" ? { uploadSessionId: origin.id } : {}),
      ...(origin?.kind === "device" ? { uploadDeviceId: origin.id } : {}),
    };
  }, []);

  // Fetch one page of media for a view.
  const fetchPage = useCallback(
    (folderId: string, skip: number, limit: number) =>
      getMedia(bookingId, { ...viewOptions(folderId), skip, limit }),
    [bookingId, viewOptions],
  );

  // Every Media id in the active view — what "Select all" needs, since the grid
  // only holds the pages scrolled so far. Server-side, so a folder with 5,000
  // photos selects all 5,000 and not just the loaded page.
  const selectAllIds = useCallback(
    () => getMediaIdsForView(bookingId, viewOptions(viewIdRef.current)),
    [bookingId, viewOptions],
  );

  // Load the first page of a view and apply its extras (folders + counts). The
  // setState calls all run after the `await`, and the body is kept inline (no
  // shared setState-only helper) so the lint pass can see that ordering. No
  // synchronous loading flag, so a folder switch swaps in the new page when it
  // arrives instead of blanking the grid to a skeleton.
  const loadFirstPage = useCallback(
    async (folderId: string, limit: number): Promise<MediaItem[]> => {
      try {
        const res = await fetchPage(folderId, 0, limit);
        const list = res.media ?? [];
        setMedia(list);
        mediaRef.current = list;
        if (res.customFolders) setFolders(res.customFolders);
        if (res.folderCounts) setFolderCounts(res.folderCounts);
        if (typeof res.likedCount === "number") setLikedCount(res.likedCount);
        if (typeof res.downloadedCount === "number") setDownloadedCount(res.downloadedCount);
        if (typeof res.totalCount === "number") {
          setTotalCount(res.totalCount);
          totalCountRef.current = res.totalCount;
        }
        const tv = typeof res.total === "number" ? res.total : list.length;
        setTotalForView(tv);
        totalForViewRef.current = tv;
        return list;
      } catch {
        return mediaRef.current;
      } finally {
        setLoading(false);
      }
    },
    [fetchPage],
  );

  // Fresh first-page load for a view (initial paint + folder switch).
  const loadView = useCallback(
    (folderId: string) => loadFirstPage(folderId, PAGE_SIZE),
    [loadFirstPage],
  );

  // Refresh the active view in place — re-fetches from the start up to however
  // many items are currently loaded, so counts stay correct after an
  // upload/delete without collapsing the scroll back to a single page.
  const reload = useCallback(
    () => loadFirstPage(viewIdRef.current, Math.max(PAGE_SIZE, mediaRef.current.length)),
    [loadFirstPage],
  );

  // Append the next page for the active view (infinite scroll). Guarded so
  // overlapping scroll events don't double-fetch the same slice.
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current) return;
    if (mediaRef.current.length >= totalForViewRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await fetchPage(
        viewIdRef.current,
        mediaRef.current.length,
        PAGE_SIZE,
      );
      const more = res.media ?? [];
      if (more.length > 0) {
        setMedia((prev) => {
          const seen = new Set(prev.map((m) => m._id));
          return [...prev, ...more.filter((m) => !seen.has(m._id))];
        });
      }
    } catch {
      /* leave the list as-is; scrolling again retries */
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [fetchPage]);

  const setActiveFolder = useCallback((folderId: string) => {
    setActiveFolderId((prev) => (prev === folderId ? prev : folderId));
  }, []);

  // Tab switches that cross the Media ↔ Smart Selects boundary swap the media
  // list's context — clear the grid to a skeleton so the incoming tab never
  // flashes the other context's photos before its own first page arrives.
  const onTabChange = useCallback((id: TabId) => {
    const prev = activeTabRef.current;
    if (prev === id) return;
    if ((prev === "smart") !== (id === "smart")) {
      setMedia([]);
      mediaRef.current = [];
      setLoading(true);
    }
    setActiveTab(id);
  }, []);

  const toggleCover = useCallback(() => {
    onTabChange("media");
    setCoverOpen((v) => !v);
  }, [onTabChange]);
  const openEdit = useCallback(() => setEditOpen(true), []);
  const requestUpload = useCallback((surface: UploadRequestSurface) => {
    onTabChange("media");
    setUploadRequest({ surface });
  }, [onTabChange]);
  const uploadRequestTaken = useCallback(() => setUploadRequest(null), []);

  // Load the first page whenever the view changes (initial paint, folder switch,
  // switching to/from the Smart Selects tab, or a `mediaSort` change — the latter
  // is a no-op for the Liked view, which has its own independent sort).
  // Clearing the grid on a tab switch is handled in `onTabChange` (an event) so
  // this effect stays a pure load.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-then-setState is the documented React pattern for effects
    void loadView(viewId);
  }, [viewId, mediaSort, originFilter, loadView]);

  /* ── upload sessions and cameras (SES-01) ───────────────────── */

  // The Filter lists. Re-read whenever the event's photo count moves (an
  // upload landed, a delete went through), which is exactly when a count in
  // them can change. A failure leaves the last lists (or none: no Filter).
  const refreshUploadOrigins = useCallback(async () => {
    try {
      setUploadOrigins(await getUploadOrigins(bookingId));
    } catch {
      /* the Filter simply stays as it was */
    }
  }, [bookingId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-then-setState is the documented React pattern for effects
    void refreshUploadOrigins();
  }, [refreshUploadOrigins, totalCount]);

  // Renaming is studio-wide; the lists (and the active filter's label) follow.
  const renameCamera = useCallback(
    async (deviceId: string, name: string) => {
      try {
        const res = await renameUploadDevice(deviceId, name);
        setOriginFilter((cur) => (cur?.kind === "device" && cur.id === deviceId ? { ...cur, label: res.label } : cur));
        await refreshUploadOrigins();
        toast(name ? "Camera renamed" : "Camera name cleared");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not rename the camera", "error");
      }
    },
    [refreshUploadOrigins, toast],
  );

  // Re-fetch the Smart Selects view when its filters change (only while active).
  useEffect(() => {
    if (viewIdRef.current === LIKED_MEDIA_ID) void loadView(LIKED_MEDIA_ID);
  }, [likedFilters, loadView]);

  // Same for "All downloaded" when its guest selection changes.
  useEffect(() => {
    if (viewIdRef.current === DOWNLOADED_MEDIA_ID) void loadView(DOWNLOADED_MEDIA_ID);
  }, [downloadedGuestIds, loadView]);

  // Authoritative booking refresh: drives meta + publish/activation state.
  // Returns the fresh publish snapshot so callers can read it without waiting
  // for the state/ref to commit.
  const reloadBooking = useCallback(async (): Promise<PublishInfo | null> => {
    try {
      const res = await getBookingById(bookingId);
      const next = normalizeMeta(res.booking, metaRef.current, { qrAuthoritative: true });
      const nextPub = normalizePublish(res.booking);
      const nextValidity = normalizeValidity(res.booking);
      validityRef.current = nextValidity;
      setMeta(next);
      setPub(nextPub);
      setValidity(nextValidity);
      setPendingValidity(normalizePendingValidity(res.booking));
      setBookingName(bookingId, next.name);
      try {
        localStorage.setItem(`event_meta_${bookingId}`, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return nextPub;
    } catch {
      return null;
    }
  }, [bookingId]);

  // Hydrate meta from the localStorage cache, then the authoritative API copy.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`event_meta_${bookingId}`);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time localStorage hydration before the authoritative fetch below
      if (raw) setMeta(JSON.parse(raw) as EventMeta);
    } catch {
      /* ignore */
    }
    void reloadBooking();
  }, [bookingId, reloadBooking]);

  // No polling for embedding/sync state: the studio never sees it (the pill is
  // "Live" the moment photos finish uploading) and the pipeline runs on its own.
  // reloadBooking still runs once on load, after each upload run, and after
  // each booking mutation.

  /* ── engine ↔ state wiring ──────────────────────────────────── */

  // Every gallery is live from creation, so every upload is tagged
  // out-of-sync — that drives the booking's unsynced counter and the amber
  // "Syncing" pill until the pipeline finishes processing the new media.
  useEffect(() => {
    engine.setOutOfSync(true);
  }, [engine]);

  // Live optimistic grid prepend as images land (batched for large uploads).
  useEffect(() => {
    const pending: Array<{ url: string; customFolderId: string }> = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (pending.length === 0) return;
      const batch = pending.splice(0, pending.length);
      const stamp = Date.now();
      setMedia((prev) => [
        ...batch.map((item, i) => ({
          _id: `optimistic-${stamp}-${i}`,
          url: item.url,
          type: "image" as const,
          booking_id: bookingId,
          custom_folder_ids: [item.customFolderId],
          createdAt: new Date().toISOString(),
        })),
        ...prev,
      ]);
    };
    const scheduleFlush = () => {
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flush();
      }, 300);
    };
    engine.onMediaUploaded((url, customFolderId) => {
      pending.push({ url, customFolderId });
      if (pending.length >= 50) {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        flush();
      } else {
        scheduleFlush();
      }
    });
    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      flush();
      engine.onMediaUploaded(null);
    };
  }, [engine, bookingId]);

  // Debounced canonical refresh as metadata chunks land in the DB.
  useEffect(() => {
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    engine.onMetadataSaved(() => {
      if (!reloadTimer) {
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          void reload();
        }, 1500);
      }
    });
    return () => {
      if (reloadTimer) clearTimeout(reloadTimer);
      engine.onMetadataSaved(null);
    };
  }, [engine, reload]);

  // Archive tiers + the last run's upload quality. These used to ride along on
  // get-media's first page, but the tier lookup scans every media document in
  // the booking (134 ms on a 20,000-photo event) and it was paying that on
  // every gallery load and every folder switch. Once per event instead, and
  // again after an upload run, which is the only thing that can change it.
  const refreshArchiveTiers = useCallback(async (): Promise<PhotoCap | null> => {
    try {
      const res = await getArchiveTiers(bookingId);
      setArchiveTiers(res.archive_tiers ?? []);
      setUploadQualityTier(res.upload_quality_tier ?? null);
      setFetchedPhotoCap(res.photo_cap ?? null);
      return res.photo_cap ?? null;
    } catch {
      // Advisory only — it labels the download row and seeds the upload
      // dialog. A failure here must not disturb the grid. (The photo cap is
      // enforced by the server whatever this page believes.)
      return null;
    }
  }, [bookingId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-then-setState is the documented React pattern for effects
    void refreshArchiveTiers();
  }, [refreshArchiveTiers]);

  // The event's change requests, read once the event says something is locked
  // (nothing to ask for otherwise). Best effort: without them the lock simply
  // shows its "Request change" button.
  const somethingLocked = meta?.nameLocked === true || meta?.coverLocked === true;
  useEffect(() => {
    if (!somethingLocked) return;
    let cancelled = false;
    getChangeRequests(bookingId)
      .then((res) => {
        if (!cancelled) setChangeRequests(res.requests ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bookingId, somethingLocked]);

  // Is the gallery ready for Guests to find their photos, or still getting
  // ready? Read when the event opens and once after each upload (below) —
  // deliberately never on a timer: a page refresh is what updates it.
  const [galleryStatus, setGalleryStatus] = useState<GalleryProcessingStatus | null>(null);
  const readGalleryStatus = useCallback(async (): Promise<GalleryProcessingStatus | null> => {
    try {
      const s = await getProcessingStatus(bookingId);
      setGalleryStatus(s);
      return s;
    } catch {
      // Unknown is shown as nothing: no chip, no warning. Never a false alarm.
      setGalleryStatus(null);
      return null;
    }
  }, [bookingId]);
  useEffect(() => {
    let cancelled = false;
    getProcessingStatus(bookingId).then(
      (s) => {
        if (!cancelled) setGalleryStatus(s);
      },
      () => {
        if (!cancelled) setGalleryStatus(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  // On run completion: reconcile media + booking, then surface the post-upload
  // banner. Purely informational — the pipeline is already embedding + syncing
  // the new photos (the pill shows "Syncing" until the backend reports done).
  const wasActiveRef = useRef(false);
  // How many photos this run finished, kept while it is active: the engine
  // resets its counters when it stops, and the dialog should say "N photos
  // uploaded" about THIS run, not the whole gallery. A chain of queued batches
  // is one run here (the engine holds `isUploading` across the hand-overs),
  // so the earlier batches' photos are added on.
  const runDoneRef = useRef(0);
  const queueDoneBefore = engine.queue.donePhotosBefore;
  // When this run started, so failures left over from an earlier one aren't
  // reported again. 0 when the page opened on a run already going.
  const runStartedAtRef = useRef(0);
  const sawIdleRef = useRef(false);
  const saveFailed = engine.progress.metadataSaveError !== null;
  const finishRun = useCallback(
    async (ranDone: number, startedAt: number, saveRefused: boolean) => {
      const records = await listByBooking(bookingId).catch(() => []);
      const failure = uploadFailureOf(records, startedAt, saveRefused);
      // All three run together: the media/booking refresh drives the visible
      // hand-off, while the usage re-read settles alongside it. This used to
      // be a full R2 re-walk (settleStorage) on every single completed
      // upload — redundant now that create-media meters incrementally.
      const [list, fresh] = await Promise.all([
        reload(),
        reloadBooking(),
        refreshDlpUsage(),
        // A finished run can have introduced a tier the event did not hold.
        refreshArchiveTiers(),
        // The photos just uploaded are now being read: what the dialog and
        // the status chip say comes from this one read.
        readGalleryStatus(),
      ]);
      // Prefer the backend's unsynced counter (photos still processing);
      // fall back to the booking-wide total from the refresh.
      // After a failure only what this run saved will do: `ranDone` also
      // counts photos from earlier uploads, and the fallbacks count them all.
      const added = failure
        ? savedSince(records, startedAt)
        : ranDone || (fresh?.unsyncedCount || 0) || totalCountRef.current || list.length;
      if (failure) for (const params of uploadFailureEvents(failure, added)) trackEvent("upload_failed", params);
      if (failure && added === 0) setUploadFailure(failure);
      if (added > 0) {
        trackEvent("upload_completed", { photo_count_bucket: photoCountBucket(added) });
        setBanner({ count: added, failure });
      }
    },
    [bookingId, reload, reloadBooking, refreshDlpUsage, refreshArchiveTiers, readGalleryStatus],
  );
  // "Try again" on a refused save reports its own result: a quick save can
  // start and finish between two progress updates, so the effect below would
  // miss it, and one it did see would be reported twice.
  const retryingSaveRef = useRef(false);
  const retrySave = useCallback(
    async (waiting: number) => {
      if (retryingSaveRef.current) return;
      retryingSaveRef.current = true;
      try {
        await engine.retryMetadataSave();
        await finishRun(waiting, runStartedAtRef.current, true);
      } finally {
        retryingSaveRef.current = false;
      }
    },
    [engine, finishRun],
  );
  useEffect(() => {
    const isActive = engine.progress.isUploading || engine.progress.isSavingMetadata;
    if (!retryingSaveRef.current) {
      if (!isActive) sawIdleRef.current = true;
      else if (!wasActiveRef.current && sawIdleRef.current) runStartedAtRef.current = Date.now();
      if (isActive) runDoneRef.current = Math.max(runDoneRef.current, queueDoneBefore + engine.progress.photosDone);
      if (wasActiveRef.current && !isActive) {
        const ranDone = runDoneRef.current;
        runDoneRef.current = 0;
        void finishRun(ranDone, runStartedAtRef.current, saveFailed);
      }
    }
    wasActiveRef.current = isActive;
  }, [engine.progress.isUploading, engine.progress.isSavingMetadata, engine.progress.photosDone, queueDoneBefore, saveFailed, finishRun]);

  /* ── derived ────────────────────────────────────────────────── */

  const engineActive = engine.progress.isUploading || engine.progress.isSavingMetadata;
  /**
   * True while a run is genuinely transferring (paused runs unlock everything).
   * This no longer freezes the workspace — the engine is module-scoped per
   * booking and survives route changes, so the Member can navigate and keep
   * working. It now gates only the two things that would actually race the
   * run: folder mutations (rename/delete/reorder, which `ensureFolders` is
   * concurrently creating into) and Locate Originals' full-disk scan.
   */
  const activeLocked = engineActive && !engine.progress.paused;
  const mediaReady = totalCount > 0;
  const hasMore = media.length < totalForView;
  const pillState = computePillState(pub);

  /* ── booking persistence (preserves event row from clobber) ─── */

  const persistBooking = useCallback(
    async (partial: UpdateBookingInput) => {
      // update-booking is conditional per field, so a partial body only touches
      // what's passed (the event date/type are preserved untouched).
      let res: Awaited<ReturnType<typeof updateBooking>>;
      try {
        res = await updateBooking(bookingId, partial);
      } catch (err) {
        // A per-plan edit lock refused the change (409). This workspace hides
        // locked controls, so it means the lock is news to this tab: one left
        // open across the deploy, or a cover set from another tab. Say what
        // the server said and refetch, so the UI locks to match. Rethrown so
        // the caller's own flow still stops.
        if (editLockCodeOf(err)) {
          toast(err instanceof Error ? err.message : "That can't be changed on this event", "error");
          void reloadBooking();
        }
        throw err;
      }
      const next = normalizeMeta(res.booking, metaRef.current);
      setMeta(next);
      try {
        localStorage.setItem(`event_meta_${bookingId}`, JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    [bookingId, toast, reloadBooking],
  );

  const saveMeta = useCallback(
    async (next: { name: string; type: string; eventDate: number | null; eventExpiry?: EventExpiryInput }) => {
      // Whether the name may change is the backend's call (`name_locked`): on
      // a pay per event event it never may, and on a storage plan event it
      // always may, including after photos sync. Renaming is safe for the
      // shared /event/<uid> link either way, which a rename no longer touches.
      const nameLocked = metaRef.current?.nameLocked === true;
      // Only send `event_name` when it actually changed — the update is
      // conditional per field, so omitting an unchanged name leaves it untouched.
      const nameChanged = next.name !== metaRef.current?.name;
      // update-booking rejects a type that says nothing, so the "Event"
      // placeholder an event with no type shows is never sent back.
      const eventType = savableEventType(next.type);
      await persistBooking({
        ...(!nameLocked && nameChanged ? { event_name: next.name } : {}),
        ...(eventType ? { event_type: eventType } : {}),
        ...(next.eventDate != null ? { event_date: next.eventDate } : {}),
        // Present only when the Studio changed it in the sheet.
        ...(next.eventExpiry ? { event_expiry: next.eventExpiry } : {}),
      });
      toast("Event details saved");
    },
    [persistBooking, toast],
  );

  /**
   * Event-scoped: one preference set per event, so this immediately covers
   * every photo already in the gallery. Routed through `persistBooking` (not a
   * second write path) so the response re-normalises into `meta` and refreshes
   * the localStorage cache exactly like every other booking edit. Rejects on
   * failure — the calling dialog owns the error surface.
   *
   * `includeBranding` rides in the SAME update-booking call when the Gallery
   * preferences modal changed "Show your studio profile": it is the landing
   * page's top-level `include_company_branding`, not a delivery preference, but
   * the Studio saves both with one button and must never see half of it land.
   */
  const saveDeliveryPreferences = useCallback(
    async (next: DeliveryPreferences, extra?: { includeBranding?: boolean }) => {
      await persistBooking({
        delivery_preferences: next,
        ...(extra?.includeBranding !== undefined ? { include_company_branding: extra.includeBranding } : {}),
      });
    },
    [persistBooking],
  );

  const saveGuestTypes = useCallback(
    async (next: string[]) => {
      await persistBooking({ guest_types: next });
    },
    [persistBooking],
  );

  const doRegeneratePasscode = useCallback(async (): Promise<string> => {
    const res = await regenerateFamilyPasscode(bookingId);
    const code = res.family_passcode;
    setMeta((prev) => (prev ? { ...prev, familyPasscode: code } : prev));
    return code;
  }, [bookingId]);

  const doAddCoupleContacts = useCallback(
    async (body: Parameters<typeof addCoupleContacts>[1]) => {
      const res = await addCoupleContacts(bookingId, body);
      setMeta((prev) => {
        if (!prev) return prev;
        const next = { ...prev, clients: res.clients };
        try {
          localStorage.setItem(`event_meta_${bookingId}`, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      return res;
    },
    [bookingId],
  );

  const doAddEventClients = useCallback(
    async (body: Parameters<typeof addEventClients>[1]) => {
      const res = await addEventClients(bookingId, body);
      setMeta((prev) => {
        if (!prev) return prev;
        const next = { ...prev, clients: res.clients };
        try {
          localStorage.setItem(`event_meta_${bookingId}`, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
      return res;
    },
    [bookingId],
  );

  const setCoverFromUrl = useCallback(
    async (url: string, position: string = "50% 50%") => {
      setCoverBusy(true);
      try {
        await persistBooking({ background_image: url, background_position: position });
        // API response may not echo background_image, so patch meta directly.
        setMeta((prev) => (prev ? { ...prev, backgroundImage: url, backgroundPosition: position } : prev));
        toast("Cover photo updated");
      } catch (err) {
        // Same as the upload path below. A refusal is a real possibility now
        // (a cover locked from another tab), not just a network failure.
        toast(err instanceof Error ? err.message : "Could not set cover", "error");
      } finally {
        setCoverBusy(false);
      }
    },
    [persistBooking, toast],
  );

  const setCoverFromFile = useCallback(
    async (file: File, position: string = "50% 50%") => {
      setCoverBusy(true);
      try {
        // Works on an event with no photos yet: the cover is its own object,
        // never a gallery photo, so it needs no folder.
        const url = await engine.uploadCover(file);
        await persistBooking({ background_image: url, background_position: position });
        // API response may not echo background_image, so patch meta directly.
        setMeta((prev) => (prev ? { ...prev, backgroundImage: url, backgroundPosition: position } : prev));
        toast("Cover photo updated");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not set cover", "error");
      } finally {
        setCoverBusy(false);
      }
    },
    [engine, persistBooking, toast],
  );

  const setCoverPosition = useCallback(
    async (position: string) => {
      setCoverBusy(true);
      try {
        await persistBooking({ background_position: position });
        setMeta((prev) => (prev ? { ...prev, backgroundPosition: position } : prev));
        toast("Cover position saved");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not save cover position", "error");
      } finally {
        setCoverBusy(false);
      }
    },
    [persistBooking, toast],
  );

  const deleteMediaIds = useCallback(
    async (ids: string[]) => {
      const real = ids.filter((id) => id && !id.startsWith("optimistic-"));
      if (real.length === 0) return;
      const prev = mediaRef.current;
      const deletedUrls = new Set(prev.filter((m) => real.includes(m._id)).map((m) => m.url));
      setMedia((cur) => cur.filter((m) => !real.includes(m._id))); // optimistic
      try {
        await deleteMedia(real);
        await reload();
        // The cover was picked from one of the deleted photos, so its file is
        // gone and the cover is cleared with it. NOT on a locked cover: there
        // the backend keeps the cover's own file when the photo is deleted
        // (and would refuse the clear), so the cover simply keeps showing.
        if (
          !metaRef.current?.coverLocked &&
          metaRef.current?.backgroundImage &&
          deletedUrls.has(metaRef.current.backgroundImage)
        ) {
          await persistBooking({ background_image: "" });
        }
        // delete-media releases the deleted bytes back to the plan, so the
        // sidebar meter is stale the moment this returns. A plain refetch, not
        // settleStorage: the backend already adjusted the figure incrementally,
        // so there's nothing to recalculate — this just reads it.
        void refreshDlpUsage();
        // On a pay per event event the photos leave the event but the uploads
        // they used stay used: re-read the cap so the page shows exactly that.
        if (fetchedPhotoCapRef.current) void refreshArchiveTiers();
        toast(`${real.length.toLocaleString("en-IN")} photo${real.length === 1 ? "" : "s"} deleted`);
      } catch (err) {
        setMedia(prev); // restore on failure
        toast(err instanceof Error ? err.message : "Could not delete — try again", "error");
      }
    },
    [persistBooking, reload, refreshDlpUsage, refreshArchiveTiers, toast],
  );

  /* ── activation actions (the only gallery controls left) ────── */

  const doDeactivate = useCallback(async () => {
    try {
      await updateGalleryActivationStatus(bookingId, false);
      await reloadBooking();
      toast("Gallery deactivated — guests can't open the link until you reactivate.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not deactivate", "error");
    }
  }, [bookingId, reloadBooking, toast]);

  const doActivate = useCallback(async () => {
    try {
      await updateGalleryActivationStatus(bookingId, true);
      await reloadBooking();
      toast("Gallery reactivated — it's live for guests again.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not reactivate", "error");
    }
  }, [bookingId, reloadBooking, toast]);

  /* ── archive / restore / clear-data lifecycle ───────────────── */

  // Archiving flips status to "archived" and starts the 7 day countdown (the
  // gallery stays open to Guests meanwhile); reloading
  // surfaces the terminal overlay in place (no navigation). Rethrows so the
  // LivePill confirm keeps its modal open on failure.
  const doArchive = useCallback(async () => {
    try {
      await archiveBooking(bookingId);
      await reloadBooking();
      toast("Event archived. Guests can open it for 7 more days.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not archive the event", "error");
      throw err;
    }
  }, [bookingId, reloadBooking, toast]);

  const [overlayBusy, setOverlayBusy] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);

  const doRestore = useCallback(async () => {
    setOverlayBusy(true);
    try {
      const res = await restoreBooking(bookingId);
      // Once status flips back to "published" the overlay unmounts and the
      // workspace becomes editable in place.
      await reloadBooking();
      toast(res.expiry_reset ? RESTORED_WITH_EXPIRY_RESET : "Event restored — you can edit it right here.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not restore the event", "error");
    } finally {
      setOverlayBusy(false);
    }
  }, [bookingId, reloadBooking, toast]);

  const doClearData = useCallback(async () => {
    setOverlayBusy(true);
    try {
      await clearBookingData(bookingId);
      try {
        await recalculateStudioStorage();
      } catch (err) {
        console.warn("[clear-data] recalculate-studio-storage failed", err);
      }
      // Media was deleted server-side — re-sync the shared storage meter.
      await refreshDlpUsage();
      // Backend flips status to "expired"; reloading turns the archived screen
      // into the terminal expired screen in place.
      await reloadBooking();
      setClearConfirm(false);
      toast("Event data cleared. Only the cover photo remains.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not clear the event data", "error");
    } finally {
      setOverlayBusy(false);
    }
  }, [bookingId, reloadBooking, refreshDlpUsage, toast]);

  /* ── pay per event validity ─────────────────────────────────── */

  const openExtend = useCallback(() => setExtendOpen(true), []);
  // Only what the pill reads, so the pill is not rebuilt when the price list
  // or the extension history is re-fetched unchanged.
  const validityEndsAt = validity?.endsAt ?? null;
  const validityExtendable = validity?.extendable === true;
  const validityLapsed = validity?.lapsed === true;
  const pendingStartsBy = pendingValidity?.startsBy ?? null;
  const pendingWindowDays = pendingValidity?.windowDays ?? null;
  const pillValidity = useMemo<LivePillValidity | null>(
    () =>
      pendingWindowDays != null
        ? { pending: true, startsBy: pendingStartsBy, windowDays: pendingWindowDays }
        : validityEndsAt == null
          ? null
          : { endsAt: validityEndsAt, extendable: validityExtendable, lapsed: validityLapsed },
    [validityEndsAt, validityExtendable, validityLapsed, pendingStartsBy, pendingWindowDays],
  );

  // Links that name a tab (?tab=access, from Needs attention's Add number) or ask for
  // the upload dialog (?upload=1, from an event card or Needs attention): do it once on
  // mount, then drop the parameters so a refresh does not repeat it.
  // `?tab=access&section=guests` (the Guests button on an event card) also opens that part of the tab.
  const [guestsFocus, setGuestsFocus] = useState<{ seq: number } | null>(null);
  useEffect(() => {
    try {
      const link = eventDeepLink(window.location.search);
      if (!link.tab && !link.upload) return;
      window.history.replaceState(window.history.state, "", withoutEventDeepLink(window.location.href));
      if (link.tab) onTabChange(link.tab);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time open from a link, read once on mount
      if (link.section === "guests") setGuestsFocus({ seq: 1 });
      if (link.upload) requestUpload("link");
    } catch {
      /* a malformed address: nothing to open */
    }
  }, [onTabChange, requestUpload]);

  // The bell's notices land on ?tab=smart&collection=<id> (and its email on
  // the same link): open Smart Selects on that collection, then drop the
  // parameters, as ?extend=1 is dropped below. Read once on mount; a notice
  // for this very event while it is open arrives as a window event instead,
  // since navigating to the same page would not mount it again.
  const [smartFocus, setSmartFocus] = useState<{ collectionId: string | null; seq: number } | null>(null);
  useEffect(() => {
    const open = (collectionId: string | null) => {
      onTabChange("smart");
      setSmartFocus((f) => ({ collectionId, seq: (f?.seq ?? 0) + 1 }));
    };
    try {
      const link = smartDeepLink(window.location.search);
      if (link) {
        window.history.replaceState(window.history.state, "", withoutDeepLink(window.location.href));
        open(link.collectionId);
      }
    } catch {
      /* a malformed address: nothing to open */
    }
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<OpenCollectionDetail>).detail;
      if (detail?.bookingId === bookingId) open(detail.collectionId);
    };
    window.addEventListener(OPEN_COLLECTION_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_COLLECTION_EVENT, onOpen);
  }, [bookingId, onTabChange]);

  // The reminder email's "Open the event" button lands on ?extend=1: open the
  // extend dialog once the event has loaded, then drop the parameter so a
  // refresh (or the back button) does not open it again. Read once, on mount.
  const wantsExtendRef = useRef(false);
  useEffect(() => {
    try {
      wantsExtendRef.current = new URLSearchParams(window.location.search).get("extend") === "1";
    } catch {
      wantsExtendRef.current = false;
    }
  }, []);
  useEffect(() => {
    if (!wantsExtendRef.current || validity == null) return;
    wantsExtendRef.current = false;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("extend");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      /* the address bar keeps the parameter; the dialog still opens once */
    }
    if (validity.extendable && !validity.lapsed) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time open from the reminder email's deep link, once the event has loaded
      setExtendOpen(true);
    } else {
      toast("This event has closed and can no longer be extended.", "error");
    }
  }, [validity, toast]);

  // The dialog's confirmation poll: re-read the event and answer its end date.
  const refreshValidityEndsAt = useCallback(async (): Promise<number | null> => {
    const fresh = await reloadBooking();
    return fresh ? (validityRef.current?.endsAt ?? null) : null;
  }, [reloadBooking]);

  const onValidityExtended = useCallback(
    (endsAt: number) => {
      setExtendOpen(false);
      toast(`Extended. This event is now live till ${formatValidityDate(endsAt)}.`);
    },
    [toast],
  );

  /* ── Live status menu (shown in the page header) ────────────── */

  const isTerminal = pub.status === "archived" || pub.status === "expired";

  // The pill is inert for the whole run (incl. paused) — toggling activation
  // mid-upload would be confusing; it re-enables once the run ends. In the
  // terminal (archived/expired) states the pill is hidden — the full-screen
  // overlay owns the Restore/Clear-data actions instead.
  const showStatusChip = galleryGettingReady(
    galleryStatus,
    meta?.deliveryPreferences?.face_search_enabled ?? DELIVERY_PREFERENCE_DEFAULTS.face_search_enabled,
  );
  const pillNode = useMemo(
    () =>
      isTerminal ? null : (
        <span className="inline-flex items-center gap-2">
        {showStatusChip && galleryStatus && <GalleryStatusChip status={galleryStatus} />}
        <LivePill
          state={pillState}
          disabled={engineActive}
          serviceType={pub.serviceType}
          onActivate={doActivate}
          onDeactivate={doDeactivate}
          onArchive={doArchive}
          validity={pillValidity}
          onExtend={openExtend}
        />
        </span>
      ),
    [isTerminal, pillState, engineActive, pub.serviceType, doActivate, doDeactivate, doArchive, pillValidity, openExtend, showStatusChip, galleryStatus],
  );

  /* ── tab gating ─────────────────────────────────────────────── */

  /**
   * No tab is gated on an upload any more — each was checked against what a
   * live run actually touches:
   *  - Gallery Design writes style/message/branding fields via update-booking.
   *    Galleries are live from creation and there is no publish action, so
   *    nothing here can submit an incomplete photo set for processing.
   *  - Access & Sharing (guest link, passcode, guest list, QR) has no data
   *    dependency on upload state at all.
   *  - Smart Selects reads likes and writes collections, never media rows.
   *    Only its Locate Originals scan is held back (see `activeLocked`), since that
   *    walks the whole disk while the compressor pool is already saturated.
   */
  const effectiveTab: TabId = activeTab;

  const tabs = useMemo(
    () => [
      { id: "media" as TabId, label: "Media", count: mediaReady ? totalCount : null },
      { id: "gallery" as TabId, label: "Gallery design" },
      { id: "access" as TabId, label: "Access & sharing" },
      { id: "smart" as TabId, label: "Smart Selects" },
    ],
    [mediaReady, totalCount],
  );

  const setLinkedQr = useCallback((qr: { uniqueId: string; imageUrl: string } | null) => {
    setMeta((prev) => (prev ? { ...prev, qrUniqueId: qr?.uniqueId, qrImageUrl: qr?.imageUrl } : prev));
  }, []);

  const ctx = useMemo(
    () => ({
      bookingId,
      meta: meta ?? { name: "Untitled event", type: "Event", eventDate: null },
      media,
      folders,
      setFolders,
      reload,
      activeFolderId,
      setActiveFolder,
      mediaSort,
      setMediaSort,
      originFilter,
      setOriginFilter,
      uploadOrigins,
      renameCamera,
      folderCounts,
      likedCount,
      archiveTiers,
      uploadQualityTier,
      photoCap,
      refreshPhotoCap: refreshArchiveTiers,
      likedFilters,
      setLikedFilters,
      smartFeed,
      setSmartFeed,
      downloadedGuestIds,
      setDownloadedGuestIds,
      downloadedCount,
      totalCount,
      totalForView,
      hasMore,
      loadingMore,
      loadMore,
      engine,
      activeLocked,
      pauseUpload,
      publishedEver: pub.hasBeenPublished,
      serviceType: pub.serviceType,
      validityPending: pendingValidity != null,
      saveMeta,
      saveDeliveryPreferences,
      saveGuestTypes,
      regenerateFamilyPasscode: doRegeneratePasscode,
      addCoupleContacts: doAddCoupleContacts,
      addEventClients: doAddEventClients,
      galleryStatus,
      setCoverFromUrl,
      setCoverFromFile,
      setCoverPosition,
      coverBusy,
      deleteMediaIds,
      selectAllIds,
      changeRequests,
      openChangeRequest: setRequestDialog,
      setLinkedQr,
      coverOpen,
      toggleCover,
      openEdit,
      uploadRequest,
      uploadRequestTaken,
      requestUpload,
      goToTab: onTabChange,
      galleryLive: pub.status === "published" && pub.isActive,
      toast,
    }),
    [bookingId, meta, media, folders, reload, activeFolderId, setActiveFolder, mediaSort, originFilter, uploadOrigins, renameCamera, folderCounts, likedCount, archiveTiers, uploadQualityTier, photoCap, refreshArchiveTiers, likedFilters, setLikedFilters, smartFeed, downloadedGuestIds, downloadedCount, totalCount, totalForView, hasMore, loadingMore, loadMore, engine, activeLocked, pauseUpload, pub.hasBeenPublished, pub.serviceType, pendingValidity, saveMeta, saveDeliveryPreferences, saveGuestTypes, doRegeneratePasscode, doAddCoupleContacts, doAddEventClients, galleryStatus, setCoverFromUrl, setCoverFromFile, setCoverPosition, coverBusy, deleteMediaIds, selectAllIds, changeRequests, setLinkedQr, coverOpen, toggleCover, openEdit, uploadRequest, uploadRequestTaken, requestUpload, onTabChange, pub.status, pub.isActive, toast],
  );

  const eventDateLabel = meta?.eventDate != null ? formatDate(meta.eventDate) : null;
  // `meta` is null until the first load lands, and `normalizeMeta` fills the
  // object on every path after that — so the fallback only covers first paint.
  const allowDownload =
    meta?.deliveryPreferences?.allow_download ?? DELIVERY_PREFERENCE_DEFAULTS.allow_download;
  // Same for the review preference: the design preview must not show a review
  // prompt the real gallery won't.
  const showGoogleReview =
    meta?.deliveryPreferences?.show_google_review ?? DELIVERY_PREFERENCE_DEFAULTS.show_google_review;
  // Same again for face search: the gallery preview must not show a My Photos
  // tab an event with it switched off doesn't have.
  const faceSearchEnabled =
    meta?.deliveryPreferences?.face_search_enabled ?? DELIVERY_PREFERENCE_DEFAULTS.face_search_enabled;

  // The countdown in the header ("Archives in 11 days"), from the same rule the Events card uses.
  // Left out while the event is not live, and for the neutral "validity starts on first upload" note.
  const countdown = getExpiryWarning({
    service_type: pub.serviceType,
    gallery_publish_status: pub.status,
    event_expiry_at: isStorageBasedPlan(pub.serviceType) ? (meta?.expiryAt ?? null) : null,
    validity_ends_at: validityEndsAt,
    validity_lapsed: validityLapsed,
    validity_pending: pendingWindowDays != null,
    validity_starts_by: pendingStartsBy,
    validity_window_days: pendingWindowDays,
  });
  const headerWarning =
    countdown && countdown.tone !== "info" && !isTerminal ? { label: countdown.label } : null;

  return (
    <EventProvider value={ctx}>
      <div className="relative flex h-full min-w-0 flex-col">
        {/* In archived/expired states the whole editing surface is blurred + inert;
            the terminal overlay below owns the only reachable actions. The Topbar
            breadcrumb (outside this component) stays interactive so the user can
            still leave. */}
        <div
          className={
            isTerminal
              ? "pointer-events-none flex h-full min-h-0 select-none flex-col overflow-hidden [filter:blur(3px)]"
              : "flex h-full min-h-0 flex-col overflow-hidden"
          }
          aria-hidden={isTerminal || undefined}
        >
          {/* The page header, then the tab strip: the workspace's locked chrome, which
              never scrolls. Only the active tab's body below owns its own scroll region(s). */}
          <EventPageHeader loading={loading} status={pillNode} warning={headerWarning} faceSearchOn={faceSearchEnabled} />
          <EventTabStrip tabs={tabs} active={effectiveTab} onChange={onTabChange} />

          {/* Media and Smart Selects: the folders rail and the tab's content are one white card
              on the panel (24px in from its edges from 640px up, full width on a phone). The
              other tabs sit straight on the panel. */}
          <div
            className={
              effectiveTab === "media" || effectiveTab === "smart"
                ? "flex min-h-0 flex-1 flex-col overflow-hidden border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] sm:mx-6 sm:mb-6 sm:mt-4 sm:rounded-card sm:border"
                : "flex min-h-0 flex-1 flex-col overflow-hidden"
            }
          >
            {effectiveTab === "media" && <MediaTab loading={loading} />}
            {effectiveTab === "smart" && <SmartSelectsTab loading={loading} focus={smartFocus} />}
            {effectiveTab === "gallery" && (
              <GalleryDesignTab
                eventName={ctx.meta.name}
                eventType={ctx.meta.type}
                eventDateLabel={eventDateLabel}
                coverUrl={ctx.meta.backgroundImage}
                coverPosition={ctx.meta.backgroundPosition}
                initialStyleVariant={ctx.meta.styleVariant}
                initialCustomMessage={ctx.meta.customMessage}
                initialIncludeBranding={ctx.meta.includeBranding}
                allowDownload={allowDownload}
                showGoogleReview={showGoogleReview}
                faceSearchEnabled={faceSearchEnabled}
                onSave={async (vals) => {
                  // Pass through current event_type/date (never event_name): this is
                  // a landing-page save, and it must not rename or clobber the event.
                  const eventType = savableEventType(ctx.meta.type);
                  await persistBooking({
                    ...vals,
                    // Only a type update-booking will accept; see saveMeta.
                    ...(eventType ? { event_type: eventType } : {}),
                    ...(ctx.meta.eventDate != null ? { event_date: ctx.meta.eventDate } : {}),
                  });
                  toast("Gallery design saved");
                }}
              />
            )}
            {effectiveTab === "access" && (
              <AccessSharingTab
                bookingId={bookingId}
                eventName={ctx.meta.name}
                uniqueIdentifier={ctx.meta.uniqueIdentifier}
                familyPasscode={ctx.meta.familyPasscode}
                qrUniqueId={ctx.meta.qrUniqueId}
                qrImageUrl={ctx.meta.qrImageUrl}
                onRegenerate={doRegeneratePasscode}
                focusGuests={guestsFocus}
              />
            )}
          </div>
        </div>

        {isTerminal && (
          <TerminalOverlay
            status={pub.status}
            coverUrl={meta?.backgroundImage}
            busy={overlayBusy}
            onRestore={doRestore}
            onClearData={() => setClearConfirm(true)}
          />
        )}
      </div>

      {editOpen && meta && (
        <EditMetaSheet
          initialName={meta.name}
          initialType={meta.type}
          initialDate={meta.eventDate}
          nameLocked={meta.nameLocked === true}
          requestChip={requestChip(changeRequests, "event_name")}
          decisionLine={decisionLine(changeRequests, "event_name")}
          onRequestChange={() => {
            setEditOpen(false);
            setRequestDialog("event_name");
          }}
          // The expiry belongs to storage plan events only, by the event's OWN plan.
          expiry={isStorageBasedPlan(pub.serviceType) ? { choice: meta.expiryChoice ?? null, at: meta.expiryAt ?? null } : undefined}
          onSave={async (next) => {
            await saveMeta(next);
            setEditOpen(false);
          }}
          onClose={() => setEditOpen(false)}
        />
      )}

      {requestDialog && (
        <RequestChangeDialog
          open
          onClose={() => setRequestDialog(null)}
          bookingId={bookingId}
          initialType={requestDialog}
          currentName={meta?.name ?? ""}
          photos={media}
          uploadCover={(file) => engine.uploadCover(file)}
          disabledTypes={changeRequests.filter((r) => r.status === "pending").map((r) => r.type)}
          onSubmitted={(created) => {
            trackEvent("change_request_submitted", { type: created.type });
            setChangeRequests((prev) => [created, ...prev]);
            toast("Request sent. We will let you know.");
          }}
        />
      )}

      {banner && (
        <UploadSuccessModal
          open
          onClose={() => setBanner(null)}
          bookingId={bookingId}
          count={banner.count}
          failure={banner.failure}
          onChooseAgain={() => {
            setBanner(null);
            requestUpload("after_failure");
          }}
          onRetrySave={() => {
            setBanner(null);
            void retrySave(banner.failure?.notSaved ?? 0);
          }}
          eventName={meta?.name || "your event"}
          uniqueIdentifier={meta?.uniqueIdentifier}
          faceSearchOn={faceSearchEnabled}
          coverUrl={meta?.backgroundImage}
          coverPosition={meta?.backgroundPosition}
        />
      )}

      {uploadFailure && (
        <UploadFailedModal
          failure={uploadFailure}
          onClose={() => setUploadFailure(null)}
          onChooseAgain={() => {
            setUploadFailure(null);
            requestUpload("after_failure");
          }}
          onRetrySave={() => {
            setUploadFailure(null);
            void retrySave(uploadFailure.notSaved);
          }}
        />
      )}

      {validity && (
        <ExtendValidityModal
          open={extendOpen}
          onClose={() => setExtendOpen(false)}
          bookingId={bookingId}
          eventName={meta?.name || "This event"}
          event={validity}
          refreshEndsAt={refreshValidityEndsAt}
          onExtended={onValidityExtended}
        />
      )}

      {clearConfirm && (
        <TypeConfirmModal
          action="delete"
          busy={overlayBusy}
          title="Clear this event's data?"
          description="This permanently removes every photo and all face-search data for this event."
          warningText="Only the cover photo is kept. Guests lose the gallery for good — this cannot be undone."
          onConfirm={doClearData}
          onCancel={() => setClearConfirm(false)}
        />
      )}

      {toastMsg && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-(--layer-toast) flex justify-center px-4">
          <div
            className={`toast-rise pointer-events-auto inline-flex items-center gap-2 rounded-field px-4 py-2.5 text-[13px] font-semibold text-white shadow-float ${
              toastMsg.type === "error" ? "bg-[var(--color-brand-danger)]" : "bg-[var(--color-brand-success)]"
            }`}
          >
            {toastMsg.message}
          </div>
        </div>
      )}
    </EventProvider>
  );
}

function formatDate(epoch: number): string {
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Full-screen panel shown over the blurred workspace when a booking is archived
 * or expired. Archived offers Restore + Clear data; expired is terminal (no
 * actions — the backend 404s on restoring an expired booking and there's nothing
 * left to clear). Sits inside the workspace's `relative` box so the Topbar
 * breadcrumb above stays reachable; the dim/blur matches the modal chrome.
 */
function TerminalOverlay({
  status,
  coverUrl,
  busy,
  onRestore,
  onClearData,
}: {
  status: GalleryPublishStatus;
  coverUrl?: string;
  busy: boolean;
  onRestore: () => void;
  onClearData: () => void;
}) {
  const archived = status === "archived";
  return (
    <div
      className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto px-4 py-8 sm:items-center"
      style={{ background: "rgba(42,34,24,0.48)", backdropFilter: "blur(3px)" }}
    >
      <div className="dash-rise w-full max-w-[460px] rounded-card border border-[var(--color-brand-border)] bg-white p-7 text-center shadow-modal">
        {coverUrl && (
          <div
            className="mx-auto mb-5 h-24 w-full max-w-[280px] overflow-hidden rounded-card"
            style={{ backgroundImage: `url(${coverUrl})`, backgroundSize: "cover", backgroundPosition: "center" }}
            aria-hidden
          />
        )}
        <span
          className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full"
          style={
            archived
              ? { background: "var(--color-brand-warning-soft)", color: "var(--color-brand-warning)" }
              : { background: "var(--color-brand-bg)", color: "var(--color-brand-muted)" }
          }
          aria-hidden
        >
          {archived ? <IconArchive size={22} /> : <IconLock size={22} />}
        </span>
        <h2 className="text-[19px] font-bold tracking-tight text-[var(--color-brand-ink)]">
          {archived ? "This event is archived" : "This event has expired"}
        </h2>
        <p className="mx-auto mt-2 max-w-[380px] text-[14px] leading-relaxed text-[var(--color-brand-muted)]">
          {archived
            ? "Guests can still open the gallery for 7 days after archiving, with a countdown. Then its photos are cleared automatically. Restore it to stop the countdown and edit it again, or clear its data now to free up storage."
            : "This event’s access window has closed and its media has been removed. The cover photo is kept for your records, but the gallery can’t be restored."}
        </p>

        {archived && (
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <Button size="touch"
              type="button"
              onClick={onRestore}
              disabled={busy}
              className="px-5"
            >
              {busy ? (
                <Spinner tone="inverse" />
              ) : null}
              Restore
            </Button>
            <button
              type="button"
              onClick={onClearData}
              disabled={busy}
              className="brand-focus inline-flex h-11 items-center justify-center gap-2 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-5 text-[14px] font-semibold text-[var(--color-brand-danger)] transition-colors hover:border-[var(--color-brand-danger)]/60 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Clear data
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
