"use client";

import { StudioAppUploadPanel } from "@/components/dashboard/StudioAppUpload";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getDashboardAttention, createCustomFolder, deleteCustomFolder, reorderCustomFolders, updateCustomFolder } from "@/lib/api";
import {
  isCountBasedPlan,
  type CustomFolder,
  type EventExpiryChoice,
  type EventExpiryInput,
  type MediaItem,
} from "@/lib/types";
import {
  eventExpiryPreview,
  expiryOutcomeLine,
  istDateInputOf,
  resolveEventExpiry,
  eventDateBounds,
  dateInWords,
  UNFINISHED_DATE_MESSAGE,
  eventDateError,
} from "@/lib/event-clients";
import { EVENT_TYPE_CHOICES, EVENT_TYPE_MAX, OTHER_EVENT_TYPE, eventTypeError, eventTypeFormValue, normalizeEventType } from "@/lib/event-type";
import { EventExpiryField } from "@/components/dashboard/EventExpiryField";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FoldersSidebar, InlineFolderInput, type FolderRow } from "@/components/dashboard/FoldersSidebar";
import { UploadModal, walkDirectoryItems, type UploadFolderOption, type UploadModalStep, type UploadQueueAhead } from "./UploadModal";
import { StopUploadDialog } from "@/components/dashboard/StopUploadDialog";
import { batchTierLabel, queueReservation, type UploadBatchSummary } from "@/lib/r2-upload/upload-queue";
import { photoCapWeight4k, uploadUnitsForSelection } from "@/lib/photo-cap";
import { onTouchUploadDevice } from "@/lib/upload-device";
import { useGalleryShare } from "@/components/dashboard/useGalleryShare";
import { missingNumberWho } from "@/lib/dashboard-home";
import { UploadProgress } from "./UploadProgress";
import { MediaGrid } from "./MediaGrid";
import { CoverBanner } from "./CoverBanner";
import { decisionLine, requestChip } from "@/lib/change-request";
import { CoverPositionModal } from "./CoverPositionModal";
import { useEvent, ALL_MEDIA_ID, type UploadRequest } from "./EventContext";
import { SortDropdown } from "./SortDropdown";
import { OriginFilterBar, OriginFilterButton } from "./OriginFilter";
import { trackEvent } from "@/lib/analytics";
import { eventStateWord } from "@/lib/analytics-params";
import { WatermarkReminderDialog } from "./WatermarkReminderDialog";
import { useReminders } from "@/components/dashboard/RemindersProvider";
import { DELIVERY_PREFERENCE_DEFAULTS } from "@/lib/delivery-preferences";
import { usePhoneUploadBlocked } from "@/lib/useStudioPhone";
import { IconCheck, IconX, IconUpload, IconEdit, IconWarning } from "./icons";
import { IconLink, IconWhatsApp } from "@/components/ui/icons";
import { Modal } from "@/components/ui/Modal";
import { PhotoCapPanel } from "@/components/billing/PhotoCapPanel";
import type { PhotoCap } from "@/lib/billing-types";
import { UploadsMeter } from "./UploadsMeter";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

/** An upload dialog opening awaiting confirmation, stashed while the watermark reminder is up. */
type UploadIntent = { step: UploadModalStep; target: UploadFolderOption | null; folderOnly: boolean };

/** A cover pick awaiting position adjustment in `CoverPositionModal` before it's persisted. */
type PendingCover = { kind: "file"; file: File; previewUrl: string } | { kind: "existing"; url: string };

/**
 * Media tab — the original event-page body (folders sidebar + cover + header +
 * grid + upload flow). Shared data comes from `EventContext`; tab-local UI state
 * (modals, active folder) stays here.
 */
export function MediaTab({ loading }: { loading: boolean }) {
  const {
    bookingId: ctxBookingId,
    meta,
    media,
    folders,
    setFolders,
    activeFolderId,
    setActiveFolder,
    mediaSort,
    setMediaSort,
    originFilter,
    setOriginFilter,
    uploadOrigins,
    renameCamera,
    folderCounts,
    archiveTiers,
    uploadQualityTier,
    photoCap,
    refreshPhotoCap,
    totalCount,
    totalForView,
    hasMore,
    loadingMore,
    loadMore,
    engine,
    activeLocked,
    pauseUpload,
    serviceType,
    validityPending,
    saveDeliveryPreferences,
    coverBusy,
    setCoverFromUrl,
    setCoverFromFile,
    setCoverPosition,
    deleteMediaIds,
    selectAllIds,
    changeRequests,
    openChangeRequest,
    coverOpen,
    uploadRequest,
    uploadRequestTaken,
    toast,
  } = useEvent();

  // One upload dialog for the whole flow. `uploadIntent` is only the state it
  // opens on — the dialog owns every step after that (destination picker →
  // file selection) internally, so switching steps never unmounts it.
  const [uploadIntent, setUploadIntent] = useState<UploadIntent | null>(null);
  // An intent stashed behind the watermark reminder — set instead of
  // `uploadIntent` when the reminder should show first; committed to
  // `uploadIntent` on Skip so the studio still lands where it asked to go.
  // Cleared on every Skip; the next upload attempt re-checks `reminderStatus`
  // fresh, so it stashes (and nags) again unless "Don't show this again" was
  // checked, which persists the dismiss server-side.
  const [pendingUploadIntent, setPendingUploadIntent] = useState<UploadIntent | null>(null);
  const { status: reminderStatus } = useReminders();
  // Phones add photos with the Studio app: every way into the dialog leads to
  // that message instead (openUpload), unless the database switch lets them.
  const phoneBlocked = usePhoneUploadBlocked();
  const [appPromptOpen, setAppPromptOpen] = useState(false);
  // Directory (folder) uploads need <input webkitdirectory>. Phone browsers have it
  // too, so the phone wording goes by onPhone below, not by this.
  const [dirSupported] = useState(
    () => typeof document === "undefined" || "webkitdirectory" in document.createElement("input"),
  );
  // Phones and tablets are asked for photos, not for a folder to drop (see lib/upload-device).
  const [onPhone] = useState(onTouchUploadDevice);
  /* The gear-icon Preferences dialog now lives on the Access & Sharing tab:
     this tab is about FILES, and what a Guest may do with them belongs beside
     the link that lets them in. The upload dialog still carries its own copy of
     the same panel as step 2, for the run being uploaded. */
  /** Set once a cancelled run has fully settled — drives the summary card. */
  // Files dropped on the empty event's drop zone, handed to the upload dialog when it opens.
  const [droppedFiles, setDroppedFiles] = useState<File[] | undefined>(undefined);
  const [cancelSummary, setCancelSummary] = useState<{ saved: number; clearedQueued: number } | null>(null);
  /** Stop was pressed with uploads queued behind the running one: ask what to do with them. */
  const [stopDialogOpen, setStopDialogOpen] = useState(false);
  // A cover pick (upload or "Set as cover photo") parked here until the studio
  // confirms its position in `CoverPositionModal` — nothing is persisted until then.
  const [pendingCover, setPendingCover] = useState<PendingCover | null>(null);
  // On a pay per event event the cover locks the moment it is set, so the
  // FIRST cover is confirmed before anything else happens: the pick waits here
  // behind a ConfirmDialog, and only then goes on to position adjustment.
  const [coverToConfirm, setCoverToConfirm] = useState<PendingCover | null>(null);
  const coverLocked = meta.coverLocked === true;
  // "Will lock once set" is a plan fact about THIS event (its own service
  // type), not the company's plan today. Before the first cover there is no
  // `cover_locked` to read: that flag only turns true once a cover exists.
  const coverLocksOnceSet = isCountBasedPlan(serviceType) && !meta.backgroundImage;

  // The photo-limit dialog, opened from the event header ("room": nothing is
  // waiting, the studio just wants more) or from a run that paused on the
  // limit ("paused": resumes that run once the capacity has landed).
  const [capDialog, setCapDialog] = useState<"room" | "paused" | null>(null);

  const paused = engine.progress.paused;
  const engineActive = engine.progress.isUploading || engine.progress.isSavingMetadata;
  const queue = engine.queue;
  /**
   * Folder edits wait while batches are queued, a pause included: a queued
   * batch names its folders by id (or by the list this page had when it was
   * added), so renaming or deleting one meanwhile could send photos into a
   * folder that is gone.
   */
  const foldersLocked = activeLocked || queue.pending.length > 0;
  /** The next batch could not start and is waiting on the studio; nothing is uploading. */
  const queueStalled = !engineActive && queue.pending.length > 0 && queue.startError !== null;
  const capPause = engine.progress.photoCapPause;
  // What the dialog is priced against. `used` is the server's figure: uploads
  // used, deleted photos included, which no count on this page can rebuild.
  // An API that predates the cumulative limit (no `in_event`) counted photos
  // in the event, so there the page's own live count is still the fresher one.
  const capForDialog: PhotoCap | null = (() => {
    const base = capPause?.photoCap ?? photoCap;
    if (!base) return null;
    if (capDialog === "paused" && capPause?.photoCap) return capPause.photoCap;
    if (base.in_event != null) return base;
    return { ...base, used: totalCount, remaining: Math.max(0, base.cap - totalCount) };
  })();
  // "populated" vs "empty" is event-level (does the booking have any media),
  // not view-level — an empty folder still shows the populated chrome with an
  // empty grid, mirroring the prior behaviour. This follows the engine alone:
  // the storage recalculation that used to hold it here has nothing to do with
  // whether the upload is over, and waiting on it made pause/cancel feel slow.
  const state: "loading" | "uploading" | "populated" | "empty" = loading
    ? "loading"
    : engineActive
    ? "uploading"
    : totalCount > 0
    ? "populated"
    : "empty";

  // First uploads are what the upload events are read for, so each says whether the event had photos yet.
  const eventState = eventStateWord(totalCount);
  // Once per opening of this tab: an upload that fails comes back to the empty event without counting again.
  const emptySeen = useRef(false);
  useEffect(() => {
    if (state !== "empty" || emptySeen.current) return;
    emptySeen.current = true;
    trackEvent("empty_event_viewed");
  }, [state]);

  const folderRows: FolderRow[] = useMemo(() => {
    if (folders.length === 0) return [];
    const allRow: FolderRow = { id: ALL_MEDIA_ID, label: "All media", count: totalCount, system: true, icon: "images" };
    const userRows: FolderRow[] = folders.map((f) => ({
      id: f._id,
      label: f.name,
      count: folderCounts[f._id] ?? 0,
      visibility: f.visibility,
    }));
    return [allRow, ...userRows];
  }, [folders, totalCount, folderCounts]);

  // A queued batch creates its folders when it starts — possibly long after the
  // dialog that added it closed — so new folders arrive here, not through a
  // callback captured back then.
  useEffect(() => {
    engine.onFoldersEnsured((ensured) => {
      setFolders((prev) => {
        const known = new Set(prev.map((f) => f._id));
        const additions = ensured
          .filter((f) => !known.has(f.id))
          .map((f) => ({ _id: f.id, name: f.name, booking_id: ctxBookingId, createdAt: new Date().toISOString() }));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    });
    return () => engine.onFoldersEnsured(null);
  }, [engine, setFolders, ctxBookingId]);

  /**
   * What the uploads running or queued will still use, so the dialog checks a
   * new batch against what will be left once they land. Null when idle.
   */
  const queueAhead: UploadQueueAhead | null = useMemo(() => {
    if (!engineActive && queue.pending.length === 0) return null;
    const p = engine.progress;
    const currentRemaining = Math.max(0, p.photosTotal - p.photosDone - p.photosFailed);
    const weight = photoCapWeight4k(photoCap);
    const r = queueReservation(queue, currentRemaining, (count, variant) => uploadUnitsForSelection(count, variant, weight));
    return {
      batches: (queue.current || engineActive ? 1 : 0) + queue.pending.length,
      photos: r.photos,
      units: photoCap ? r.units : 0,
      gb: r.gb,
    };
    // Re-priced when a batch starts, ends or is added — not on every progress tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, engineActive, photoCap, uploadIntent]);

  /** Destination options for the upload dialog's picker step. */
  const uploadFolderOptions: UploadFolderOption[] = useMemo(
    () => folders.map((f) => ({ id: f._id, name: f.name })),
    [folders],
  );

  const activeFolderLabel =
    activeFolderId === ALL_MEDIA_ID
      ? "All Media"
      : folders.find((f) => f._id === activeFolderId)?.name ?? "Folder";
  const activeIsSystem = activeFolderId === ALL_MEDIA_ID;

  const handleRename = useCallback(
    async (folderId: string, name: string) => {
      try {
        await updateCustomFolder(folderId, { name });
        setFolders((prev) => prev.map((f) => (f._id === folderId ? { ...f, name } : f)));
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not rename folder", "error");
      }
    },
    [setFolders, toast],
  );

  // Folder create needs the bookingId — read it from context.
  const bookingId = ctxBookingId;

  /**
   * Create a folder and merge it into the sidebar list. Returns the folder so
   * callers that need to act on it next (the upload dialog's "+ New folder"
   * chip, which drops straight into uploading to it) don't have to re-find it;
   * null means the create failed and the error has already been toasted.
   */
  const createFolder = useCallback(
    async (name: string): Promise<UploadFolderOption | null> => {
      try {
        const res = await createCustomFolder(bookingId, name);
        setFolders((prev) => {
          // The backend reuses an existing folder for a duplicate name (same
          // case-insensitive/trimmed match) and returns its id — don't add a
          // second row sharing that id.
          if (prev.some((f) => f._id === res.custom_folder_id)) return prev;
          return [
            ...prev,
            { _id: res.custom_folder_id, name, booking_id: bookingId, createdAt: new Date().toISOString() },
          ];
        });
        return { id: res.custom_folder_id, name };
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not create folder", "error");
        return null;
      }
    },
    [bookingId, setFolders, toast],
  );

  const addFolder = useCallback(
    async (name: string) => {
      await createFolder(name);
    },
    [createFolder],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      try {
        await deleteCustomFolder(folderId);
        setFolders((prev) => prev.filter((f) => f._id !== folderId));
        if (activeFolderId === folderId) setActiveFolder(ALL_MEDIA_ID);
      } catch (err) {
        if (err instanceof ApiError && err.status === 400) {
          const count = (err.body as { mediaCount?: number } | null)?.mediaCount;
          toast(
            typeof count === "number"
              ? `This folder has ${count.toLocaleString("en-IN")} photo${count === 1 ? "" : "s"} — remove them first.`
              : "This folder isn't empty — remove its photos first.",
            "error",
          );
        } else {
          toast(err instanceof Error ? err.message : "Could not delete folder", "error");
        }
      }
    },
    [activeFolderId, setActiveFolder, setFolders, toast],
  );

  // Drag-and-drop reorder: apply the new order immediately (dnd-kit already
  // reflects it visually mid-drag) and revert only if the persist call fails.
  const handleReorderFolders = useCallback(
    async (orderedIds: string[]) => {
      const prevFolders = folders;
      const byId = new Map(prevFolders.map((f) => [f._id, f]));
      const reordered = orderedIds
        .map((id) => byId.get(id))
        .filter((f): f is CustomFolder => Boolean(f));
      setFolders(reordered);
      try {
        await reorderCustomFolders(bookingId, orderedIds);
      } catch (err) {
        setFolders(prevFolders);
        toast(err instanceof Error ? err.message : "Could not save folder order", "error");
      }
    },
    [bookingId, folders, setFolders, toast],
  );

  // "Highlights": toggle a folder's public/private visibility (kebab menu).
  // Optimistic, matching the delete/reorder pattern above.
  const handleToggleVisibility = useCallback(
    async (folderId: string) => {
      const current = folders.find((f) => f._id === folderId);
      if (!current) return;
      const next: "private" | "public" = current.visibility === "public" ? "private" : "public";
      setFolders((prev) => prev.map((f) => (f._id === folderId ? { ...f, visibility: next } : f)));
      try {
        await updateCustomFolder(folderId, { visibility: next });
      } catch (err) {
        setFolders((prev) =>
          prev.map((f) => (f._id === folderId ? { ...f, visibility: current.visibility } : f)),
        );
        toast(
          err instanceof Error
            ? err.message
            : next === "public"
            ? "Could not make folder public"
            : "Could not remove folder from Highlights",
          "error",
        );
      }
    },
    [folders, setFolders, toast],
  );

  // A new file was picked as the cover — park it for position adjustment
  // instead of uploading/persisting right away.
  const pickCoverFile = useCallback(
    (file: File) => {
      const pick: PendingCover = { kind: "file", file, previewUrl: URL.createObjectURL(file) };
      if (coverLocksOnceSet) setCoverToConfirm(pick);
      else setPendingCover(pick);
    },
    [coverLocksOnceSet],
  );

  // "Set as cover photo" from the grid — same parking, no upload needed since
  // the image is already on R2.
  const pickCoverFromMedia = useCallback(
    (item: MediaItem) => {
      const pick: PendingCover = { kind: "existing", url: item.url };
      if (coverLocksOnceSet) setCoverToConfirm(pick);
      else setPendingCover(pick);
    },
    [coverLocksOnceSet],
  );

  /** The Studio went ahead: the pick moves on to position adjustment. */
  const confirmCoverPick = useCallback(() => {
    setCoverToConfirm((pick) => {
      if (pick) setPendingCover(pick);
      return null;
    });
  }, []);

  /** The Studio backed out: nothing was set, and a picked file's preview is freed. */
  const cancelCoverPick = useCallback(() => {
    setCoverToConfirm((pick) => {
      if (pick?.kind === "file") URL.revokeObjectURL(pick.previewUrl);
      return null;
    });
  }, []);

  const closePendingCover = useCallback(() => {
    setPendingCover((prev) => {
      if (prev?.kind === "file") URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const confirmPendingCover = useCallback(
    async (position: string) => {
      if (!pendingCover) return;
      if (pendingCover.kind === "file") {
        await setCoverFromFile(pendingCover.file, position);
        URL.revokeObjectURL(pendingCover.previewUrl);
      } else {
        await setCoverFromUrl(pendingCover.url, position);
      }
      setPendingCover(null);
    },
    [pendingCover, setCoverFromFile, setCoverFromUrl],
  );

  const showUploadDialog = useCallback(
    (intent: UploadIntent) => {
      trackEvent("upload_dialog_opened", { step: intent.step, event_state: eventState });
      setUploadIntent(intent);
    },
    [eventState],
  );

  // Both entry points route through this: while `reminderStatus.watermark.
  // should_show` is true, the intent is stashed instead of opened directly
  // and the reminder dialog takes over — Skip commits it straight into the
  // upload modal. `should_show` is `!complete && dismissed_at == null`
  // server-side, so this repeats on every upload attempt until either a
  // preset exists or the studio checks "Don't show this again".
  const openUpload = useCallback(
    (intent: UploadIntent) => {
      if (phoneBlocked) {
        setAppPromptOpen(true);
      } else if (reminderStatus?.watermark.should_show) {
        trackEvent("watermark_reminder_shown", { event_state: eventState });
        setPendingUploadIntent(intent);
      } else {
        showUploadDialog(intent);
      }
    },
    [reminderStatus, phoneBlocked, eventState, showUploadDialog],
  );

  const handleUploadMore = useCallback(() => {
    // System views (All Media / Liked Media) aren't real upload targets — open
    // on the destination step. A real folder tab uploads straight into it.
    openUpload(
      activeIsSystem
        ? { step: "picker", target: null, folderOnly: false }
        : { step: "select", target: { id: activeFolderId, name: activeFolderLabel }, folderOnly: false },
    );
  }, [activeIsSystem, activeFolderId, activeFolderLabel, openUpload]);

  // First upload for the event (empty state): no folders exist yet, so go
  // straight to picking — folders are created by name at upload time.
  const handleBulkUpload = useCallback(() => {
    openUpload({ step: "select", target: null, folderOnly: false });
  }, [openUpload]);

  // The page header's Upload (and a ?upload=1 link) ask for the dialog from outside this tab:
  // open it once per request, as soon as the event has loaded. An empty event has no
  // folders yet, so it goes straight to picking; otherwise Upload asks where the photos go
  // (or uploads straight into the open folder), as the Upload button always did.
  // During an upload it opens all the same: the new batch joins the queue.
  const seenUploadRequest = useRef<UploadRequest | null>(null);
  useEffect(() => {
    if (!uploadRequest || uploadRequest === seenUploadRequest.current || state === "loading") return;
    seenUploadRequest.current = uploadRequest;
    uploadRequestTaken();
    // An empty event on a phone already shows the app message on the page.
    if (phoneBlocked && state === "empty") return;
    // Counted here rather than where it was asked: only now is it known whether the event has photos.
    trackEvent("upload_pressed", { surface: uploadRequest.surface, event_state: eventState });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opens the dialog once per request made from outside this tab
    if (state === "empty" || folders.length === 0) handleBulkUpload();
    else handleUploadMore();
  }, [uploadRequest, uploadRequestTaken, state, eventState, folders.length, phoneBlocked, handleBulkUpload, handleUploadMore]);

  // "Queue another upload" on the progress card.
  const handleQueueAnother = useCallback(() => {
    trackEvent("upload_pressed", { surface: "progress_card", event_state: eventState });
    if (folders.length === 0) handleBulkUpload();
    else handleUploadMore();
  }, [folders.length, eventState, handleBulkUpload, handleUploadMore]);

  const handleWatermarkReminderSkip = useCallback(() => {
    if (pendingUploadIntent) showUploadDialog(pendingUploadIntent);
    setPendingUploadIntent(null);
  }, [pendingUploadIntent, showUploadDialog]);

  const closeUploadModal = useCallback(() => {
    setUploadIntent(null);
    setDroppedFiles(undefined);
  }, []);

  // Cancel, then tell the studio exactly where it landed. `savedCount` comes
  // from the engine and counts only photos whose metadata save confirmed — a
  // create-media batch that failed on the way out is not "delivered".
  //
  // Stops everything: the running batch and any queued behind it.
  const handleCancelUpload = useCallback(async () => {
    // The event's own state, not the engine's saved count: that one also counts photos from earlier uploads.
    trackEvent("upload_cancelled", { event_state: eventState });
    const clearedQueued = engine.queue.pending.length;
    const { savedCount } = await engine.cancelUpload();
    setCancelSummary({ saved: savedCount, clearedQueued });
  }, [engine, eventState]);

  /** Stop pressed. With uploads queued behind this one, ask whether the next should start. */
  const requestStop = useCallback(() => {
    if (engine.queue.pending.length > 0) setStopDialogOpen(true);
    else void handleCancelUpload();
  }, [engine, handleCancelUpload]);

  /** Stop this batch only; the next queued one starts once it has settled. */
  const handleStopAndStartNext = useCallback(async () => {
    setStopDialogOpen(false);
    const next = engine.queue.pending[0];
    trackEvent("upload_cancelled", { event_state: eventState });
    const { savedCount } = await engine.cancelAndStartNext();
    toast(
      `${savedCount > 0 ? `Stopped — ${savedCount.toLocaleString("en-IN")} photo${savedCount === 1 ? "" : "s"} kept. ` : "Stopped. "}` +
        (next ? `Starting “${next.label}”.` : "Starting the next upload."),
      "success",
    );
  }, [engine, eventState, toast]);

  // Folders and media scroll independently. When the cursor is over the
  // folders column and it has no (more) room to scroll in the wheel's
  // direction, forward the delta to the media column instead of letting the
  // event die (or bubble past both, to the page).
  const foldersElRef = useRef<HTMLElement | null>(null);
  const mediaScrollRef = useRef<HTMLDivElement | null>(null);
  const handleFoldersWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const folders = foldersElRef.current;
    const mediaEl = mediaScrollRef.current;
    if (!folders || !mediaEl) return;
    const scrollingDown = e.deltaY > 0;
    const atTop = folders.scrollTop <= 0;
    const atBottom = folders.scrollTop + folders.clientHeight >= folders.scrollHeight - 1;
    const foldersCanAbsorb =
      folders.scrollHeight > folders.clientHeight && ((scrollingDown && !atBottom) || (!scrollingDown && !atTop));
    if (!foldersCanAbsorb) {
      e.preventDefault();
      mediaEl.scrollTop += e.deltaY;
    }
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-1 items-stretch overflow-hidden">
      <div className="flex h-full shrink-0" onWheel={handleFoldersWheel}>
        <FoldersSidebar
          folders={folderRows}
          activeFolderId={activeFolderId}
          onSelect={setActiveFolder}
          onRename={handleRename}
          onAddFolder={folderRows.length > 0 ? addFolder : undefined}
          onDelete={handleDeleteFolder}
          onReorder={handleReorderFolders}
          onToggleVisibility={handleToggleVisibility}
          disabled={foldersLocked}
          scrollRef={foldersElRef}
          footer={photoCap && state !== "loading" ? <UploadsMeter cap={photoCap} onAddCapacity={() => setCapDialog("room")} /> : undefined}
        />
      </div>

      <div ref={mediaScrollRef} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {/* Phones, on an event that has photos: where to add more of them. */}
        {phoneBlocked && state === "populated" && (
          <div className="flex shrink-0 items-center gap-3 border-b border-[var(--color-brand-border)] bg-[var(--color-brand-terracotta-soft)] px-4 py-2.5">
            <p className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-[var(--color-brand-ink)]">Add more photos with the Studio app or on a computer.</p>
            <Button variant="secondary" size="sm" onClick={() => setAppPromptOpen(true)} className="shrink-0">
              Show me how
            </Button>
          </div>
        )}
        {foldersLocked && !queueStalled && (
          <div className="flex shrink-0 items-start gap-2 border-b border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-4 py-2 text-[12.5px] font-medium leading-snug text-[var(--color-brand-warning)] sm:items-center sm:px-10">
            <IconWarning size={14} className="mt-px shrink-0 sm:mt-0" />
            <span>
              {queue.pending.length > 0
                ? `Uploading — ${queue.pending.length.toLocaleString("en-IN")} more queued. Carry on working anywhere in the studio, just keep this tab open. Folder edits wait until the queue is done.`
                : "Uploading — carry on working anywhere in the studio, just keep this tab open. Folder edits wait until it’s done."}
            </span>
          </div>
        )}

        {/* The next queued batch couldn't start (its folders couldn't be
            created, after retries). Nothing is uploading; the queue waits on
            the studio rather than silently dropping a camera's photos. */}
        {queueStalled && state !== "loading" && (
          <QueueStalledCard
            message={queue.startError ?? ""}
            pending={queue.pending}
            onRetry={() => engine.retryQueue()}
            onRemove={(id) => engine.removeQueued(id)}
          />
        )}

        {/* Phones have no folders rail, so the uploads meter sits here, above the folder strip. */}
        {photoCap && state !== "loading" && (
          <div className="shrink-0 border-b border-[var(--color-brand-divider)] px-4 py-3 md:hidden">
            <UploadsMeter cap={photoCap} onAddCapacity={() => setCapDialog("room")} />
          </div>
        )}

        {/* The cover is independent of the photos: it can be set before the
            first upload (and stays visible, read-only, while one runs), so a
            gallery can look finished before anything is delivered. It opens
            from the thumbnail in the header below, so the photos are what this
            tab shows first. */}
        {state !== "loading" && coverOpen && (
          <CoverBanner
            coverUrl={meta.backgroundImage}
            coverPosition={meta.backgroundPosition}
            busy={coverBusy}
            disabled={activeLocked}
            coverLocked={coverLocked}
            requestChip={requestChip(changeRequests, "cover_photo")}
            decisionLine={decisionLine(changeRequests, "cover_photo")}
            onRequestChange={() => openChangeRequest("cover_photo")}
            onSetFromFile={pickCoverFile}
            onSavePosition={setCoverPosition}
          />
        )}


        {/* A run that ENDED with photos the limit refused: their bytes are
            uploaded, their rows are not in the gallery. Nothing is spinning, so
            without this the studio would never know they are waiting. */}
        {!engineActive && capPause && state !== "loading" && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-brand-border)] bg-[var(--color-brand-warning-soft)] px-6 py-3.5 sm:px-10">
            <div className="flex items-start gap-2.5">
              <IconWarning size={15} className="mt-0.5 shrink-0 text-[var(--color-brand-warning)]" />
              <p className="text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]">
                This event reached its upload limit. {capPause.waiting.toLocaleString("en-IN")} photo
                {capPause.waiting === 1 ? " is" : "s are"} waiting.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {/* Saves the waiting ones again without buying anything (capacity
                  may have been added from another device), and re-shows this
                  notice if the event is still full. Deleting photos does not
                  free room: deleted photos still count. */}
              <button
                type="button"
                onClick={() => void engine.resumeAfterPhotoCap()}
                className="brand-focus rounded-md px-3 py-2 text-[12.5px] font-semibold text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => setCapDialog("paused")}
                className="brand-focus inline-flex items-center rounded-md bg-[var(--color-brand-terracotta)] px-3.5 py-2 text-[12.5px] font-semibold text-white hover:bg-[var(--color-brand-terracotta-deep)]"
              >
                Add capacity
              </button>
            </div>
          </div>
        )}

        {/* Mobile folder switcher (desktop uses the FoldersSidebar). */}
        {state === "populated" && folderRows.length > 0 && (
          <MobileFolderStrip
            folders={folderRows}
            activeFolderId={activeFolderId}
            onSelect={setActiveFolder}
            onAddFolder={addFolder}
            onRename={handleRename}
            disabled={activeLocked}
          />
        )}

        {state === "loading" && <LoadingBody />}
        {state === "empty" && (
          <EmptyEvent
            onChooseFiles={() => {
              trackEvent("upload_pressed", { surface: "empty_event", event_state: eventState });
              handleBulkUpload();
            }}
            onDropFiles={(files) => {
              trackEvent("upload_pressed", { surface: "empty_event_drop", event_state: eventState });
              setDroppedFiles(files);
              handleBulkUpload();
            }}
            dirSupported={dirSupported}
            phoneBlocked={phoneBlocked}
            onPhone={onPhone}
          />
        )}
        {state === "uploading" && (
          <UploadProgress
            progress={engine.progress}
            queue={queue}
            onStop={requestStop}
            onTogglePause={() => (paused ? engine.resume() : pauseUpload())}
            onAddCapacity={() => setCapDialog("paused")}
            onAddMore={phoneBlocked ? undefined : handleQueueAnother}
            onRemoveQueued={(id) => engine.removeQueued(id)}
          />
        )}
        {state === "populated" && (
          <PopulatedBody
            activeFolderLabel={activeFolderLabel}
            activeIsSystem={activeIsSystem}
            count={totalForView}
            folderCount={folders.length}
            items={media}
            hasMore={hasMore}
            loadingMore={loadingMore}
            onLoadMore={loadMore}
            disabled={activeLocked}
            onDeleteMany={deleteMediaIds}
            onSelectAll={selectAllIds}
            totalForView={totalForView}
            viewKey={activeFolderId}
            coverUrl={meta.backgroundImage}
            coverLocked={coverLocked}
            onSetCover={pickCoverFromMedia}
            notify={toast}
            onRename={() => {
              if (!activeIsSystem) {
                const next = window.prompt("Rename folder", activeFolderLabel);
                if (next && next.trim() && next.trim() !== activeFolderLabel) {
                  void handleRename(activeFolderId, next.trim());
                }
              }
            }}
            mediaSort={mediaSort}
            onSortChange={setMediaSort}
            originButton={
              uploadOrigins && (uploadOrigins.sessions.length > 0 || uploadOrigins.devices.length > 0) ? (
                <OriginFilterButton
                  origins={uploadOrigins}
                  value={originFilter}
                  onChange={setOriginFilter}
                  onRenameCamera={renameCamera}
                />
              ) : null
            }
            originBar={
              originFilter ? (
                <OriginFilterBar
                  filter={originFilter}
                  count={totalForView}
                  folderLabel={activeIsSystem ? null : activeFolderLabel}
                  capNote={
                    photoCap
                      ? `Deleted photos still count toward this event’s ${photoCap.cap.toLocaleString("en-IN")} uploads.`
                      : null
                  }
                  disabled={activeLocked}
                  onClear={() => setOriginFilter(null)}
                  onDeleteAll={async () => {
                    // Exactly the photos this view holds (filter AND folder),
                    // through the selection delete's own path: cover, storage
                    // meter, photo cap and toast all behave as they do there.
                    const ids = await selectAllIds();
                    await deleteMediaIds(ids);
                    setOriginFilter(null);
                  }}
                />
              ) : null
            }
          />
        )}
      </div>

      <UploadModal
        open={!!uploadIntent}
        onClose={closeUploadModal}
        initialStep={uploadIntent?.step ?? "select"}
        initialTarget={uploadIntent?.target ?? null}
        initialFolderOnly={uploadIntent?.folderOnly ?? false}
        folders={uploadFolderOptions}
        onCreateFolder={createFolder}
        preferences={meta.deliveryPreferences ?? DELIVERY_PREFERENCE_DEFAULTS}
        onSavePreferences={saveDeliveryPreferences}
        bookingArchiveTiers={archiveTiers}
        bookingUploadTier={uploadQualityTier}
        bookingId={ctxBookingId}
        photoCap={photoCap}
        eventCapped={photoCap !== null || isCountBasedPlan(serviceType)}
        refreshPhotoCap={refreshPhotoCap}
        startsValidity={validityPending}
        sessionWatermark={engine.sessionWatermark}
        eventType={meta.type}
        initialFiles={droppedFiles}
        eventState={eventState}
        queueAhead={queueAhead}
        onStart={(plan) => {
          // Starts now when nothing is uploading; otherwise joins the queue.
          const queuedBehind = engineActive || queue.pending.length > 0;
          const shared = {
            variant: plan.variant,
            watermark: plan.watermark,
            watermarkPresetId: plan.watermarkPresetId,
            capUnits: plan.capUnits ?? null,
            estimateGB: plan.estimateGB ?? null,
          };
          const added =
            plan.mode === "single"
              ? engine.startUpload({
                  files: plan.files,
                  targetFolderId: plan.targetFolderId,
                  targetFolderName: plan.targetFolderName,
                  ...shared,
                })
              : engine.startUpload({
                  groups: plan.groups,
                  existingFolders: folders.map((f) => ({ name: f.name, id: f._id })),
                  ...shared,
                });
          if (added && queuedBehind) {
            toast(
              `“${added.label}” added to the queue · ${added.photoCount.toLocaleString("en-IN")} photo${added.photoCount === 1 ? "" : "s"}, ${batchTierLabel(added.variant)}. It starts when the uploads ahead finish.`,
              "success",
            );
          }
        }}
      />

      <Modal open={appPromptOpen} onClose={() => setAppPromptOpen(false)} title="Add photos" size="sm">
        <StudioAppUploadPanel bookingId={ctxBookingId} compact />
      </Modal>

      <WatermarkReminderDialog open={!!pendingUploadIntent} onSkip={handleWatermarkReminderSkip} />

      <Modal
        open={capDialog !== null && capForDialog !== null}
        onClose={() => setCapDialog(null)}
        title="Photo limit"
        size="md"
      >
        {capDialog !== null && capForDialog !== null && (
          <PhotoCapPanel
            bookingId={ctxBookingId}
            photoCap={capForDialog}
            incoming={capDialog === "paused" ? (capPause?.waitingUnits ?? capPause?.waiting ?? 0) : 0}
            context={capDialog}
            refreshPhotoCap={refreshPhotoCap}
            onCapacityAdded={() => {
              const resumeRun = capDialog === "paused";
              setCapDialog(null);
              toast("Photo capacity added to this event.", "success");
              // Only now: the cap has grown, so the server will accept the rest.
              if (resumeRun) void engine.resumeAfterPhotoCap();
            }}
            secondary={
              capDialog === "paused" && engineActive
                ? {
                    label: "Stop here",
                    onClick: () => {
                      setCapDialog(null);
                      requestStop();
                    },
                  }
                : undefined
            }
          />
        )}
      </Modal>

      {cancelSummary && (
        <CancelSummaryCard
          saved={cancelSummary.saved}
          clearedQueued={cancelSummary.clearedQueued}
          onClose={() => setCancelSummary(null)}
        />
      )}

      <StopUploadDialog
        open={stopDialogOpen && engineActive}
        current={queue.current}
        pending={queue.pending}
        onKeepUploading={() => setStopDialogOpen(false)}
        onStopAll={() => {
          setStopDialogOpen(false);
          void handleCancelUpload();
        }}
        onStopAndStartNext={() => void handleStopAndStartNext()}
      />


      <ConfirmDialog
        open={coverToConfirm !== null}
        title="Set this as the cover?"
        description="On pay per event plans the cover can't be changed after this."
        confirmLabel="Set cover"
        onConfirm={confirmCoverPick}
        onCancel={cancelCoverPick}
      />

      {pendingCover && (
        <CoverPositionModal
          imageUrl={pendingCover.kind === "file" ? pendingCover.previewUrl : pendingCover.url}
          busy={coverBusy}
          onSave={confirmPendingCover}
          onCancel={closePendingCover}
        />
      )}
    </div>
  );
}

/**
 * An event with no photos yet. A large drop zone for the shoot folder (a drop opens the
 * upload dialog with those files already in it; Choose files opens it empty), a card saying
 * the gallery link is already live, and, when the server reports one, a strip about a missing
 * WhatsApp number for the couple. The dialog and the engine are the ones every upload uses.
 */
function EmptyEvent({
  onChooseFiles,
  onDropFiles,
  dirSupported,
  phoneBlocked,
  onPhone,
}: {
  onChooseFiles: () => void;
  onDropFiles: (files: File[]) => void;
  dirSupported: boolean;
  /** A phone, where photos are added with the Studio app: that message takes the drop zone's place. */
  phoneBlocked: boolean;
  /** Phones and tablets: asks for photos, since there is nothing to drop. */
  onPhone: boolean;
}) {
  const { bookingId, meta, galleryLive, goToTab } = useEvent();
  const share = useGalleryShare({ name: meta.name, unique_identifier: meta.uniqueIdentifier, background_image: meta.backgroundImage });
  const [over, setOver] = useState(false);

  // The server's own list of what needs attention: a "missing_number" row for this event is its report.
  const [missing, setMissing] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getDashboardAttention()
      .then((res) => {
        const row = res.items.find((i) => i.kind === "missing_number" && i.booking_id === bookingId);
        if (!cancelled) setMissing(row && row.kind === "missing_number" ? missingNumberWho(row.roles) : null);
      })
      .catch(() => {
        /* the strip is a nudge: without the answer, show nothing */
      });
    return () => {
      cancelled = true;
    };
  }, [bookingId]);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setOver(false);
    const items = e.dataTransfer.items;
    if (items && items.length > 0 && (items[0] as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry) {
      walkDirectoryItems(items)
        .then((all) => (all.length > 0 ? onDropFiles(all) : onChooseFiles()))
        .catch(() => onChooseFiles());
      return;
    }
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onDropFiles(files);
  }

  return (
    <div className="mx-4 my-6 flex flex-col gap-4 sm:mx-10">
      {missing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-field border border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-4 py-3">
          <p className="type-body min-w-0 flex-1">
            <strong className="font-bold text-[var(--color-brand-ink)]">No WhatsApp number for {missing}.</strong> Add one so we can tell them when photos are ready.
          </p>
          <Button variant="secondary" size="sm" onClick={() => goToTab("access")}>
            Add number
          </Button>
        </div>
      )}

      {phoneBlocked ? (
        <div className="rounded-card border border-[var(--color-brand-border)] bg-white px-5 py-8">
          <StudioAppUploadPanel bookingId={bookingId} />
        </div>
      ) : (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center gap-3 rounded-card border-2 border-dashed px-6 py-14 text-center transition-colors ${
          over ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]" : "border-[var(--color-brand-control)] bg-white"
        }`}
      >
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-card bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]">
          <IconUpload size={26} />
        </span>
        <h3 className="text-[20px] font-bold tracking-tight text-[var(--color-brand-ink)]">
          {onPhone ? "Add your first photos" : "Drop the shoot folder here"}
        </h3>
        <p className="type-body max-w-[420px]">
          {onPhone
            ? "Choose them from this device. You can add more later, from here or from a computer."
            : dirSupported ? "Folders inside it become folders in the gallery." : "Folder uploads that keep your subfolders are available on desktop."}
        </p>
        <Button size="touch" onClick={onChooseFiles} className="mt-1 px-5">
          {onPhone ? "Choose photos" : "Choose files"}
        </Button>
        <p className="type-meta">JPG · PNG · HEIC · WebP · no size limit</p>
      </div>
      )}

      {galleryLive && share.url && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-[var(--color-brand-border)] bg-white px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="type-title">The gallery link is already live</p>
            <p className="type-body mt-0.5">Send it to the couple now. Photos appear for them as soon as you upload.</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button variant="secondary" className="gap-1.5" onClick={() => void share.copy()}>
              {share.copied ? <IconCheck size={15} /> : <IconLink size={15} />}
              {share.copied ? "Copied" : "Copy link"}
            </Button>
            <Button variant="secondary" className="gap-1.5" onClick={share.sendWhatsApp}>
              <IconWhatsApp size={16} />
              Share on WhatsApp
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── mobile folder strip (desktop uses FoldersSidebar) ──────────── */

/**
 * Horizontal, scrollable folder chips shown only below md. Mirrors the
 * FoldersSidebar's switch/add/rename behaviour: tapping the active user folder
 * enters rename (reusing InlineFolderInput); a dashed chip adds a folder. Styled
 * like the Events-page status filter chips.
 */
function MobileFolderStrip({
  folders,
  activeFolderId,
  onSelect,
  onAddFolder,
  onRename,
  disabled,
}: {
  folders: FolderRow[];
  activeFolderId: string;
  onSelect: (id: string) => void;
  onAddFolder: (name: string) => void | Promise<void>;
  onRename: (id: string, name: string) => void | Promise<void>;
  disabled: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);

  return (
    <div className="shrink-0 border-b border-[var(--color-brand-border)] bg-white px-4 py-2.5 md:hidden">
      <div className="flex items-center gap-1.5 overflow-x-auto">
        {folders.map((f) => {
          const selected = f.id === activeFolderId;
          if (selected && renaming && !f.system) {
            return (
              <div
                key={f.id}
                className="flex h-8 shrink-0 items-center rounded-full border border-[var(--color-brand-terracotta)] bg-white px-2"
              >
                <InlineFolderInput
                  initial={f.label}
                  onCommit={async (name) => {
                    setRenaming(false);
                    const trimmed = name.trim();
                    if (trimmed && trimmed !== f.label) await onRename(f.id, trimmed);
                  }}
                  onCancel={() => setRenaming(false)}
                />
              </div>
            );
          }
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                // Tapping the already-active user folder switches it into
                // rename — but renaming is a mutation, so it waits for the
                // upload. Switching folders never does.
                if (selected && !f.system && !disabled) setRenaming(true);
                else onSelect(f.id);
              }}
              aria-pressed={selected}
              className={`brand-focus flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors ${
                selected
                  ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]"
                  : "border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] text-[var(--color-brand-muted)] hover:border-[var(--color-brand-outline)]"
              }`}
            >
              <span>{f.label}</span>
              <span className="tabular-nums opacity-70">{f.count.toLocaleString("en-IN")}</span>
              {selected && !f.system && !disabled && <IconEdit size={12} />}
            </button>
          );
        })}

        {adding ? (
          <div className="flex h-8 shrink-0 items-center rounded-full border border-[var(--color-brand-terracotta)] bg-white px-2">
            <InlineFolderInput
              placeholder="New folder name"
              onCommit={async (name) => {
                setAdding(false);
                if (name.trim()) await onAddFolder(name.trim());
              }}
              onCancel={() => setAdding(false)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            disabled={disabled}
            className="brand-focus flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-[var(--color-brand-border)] px-3 text-xs font-semibold text-[var(--color-brand-muted)] hover:border-[var(--color-brand-outline)] hover:text-[var(--color-brand-ink)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="text-[14px] leading-none">+</span>
            Add folder
          </button>
        )}
      </div>
    </div>
  );
}

function PopulatedBody({
  activeFolderLabel,
  activeIsSystem,
  count,
  folderCount,
  items,
  hasMore,
  loadingMore,
  onLoadMore,
  disabled,
  onDeleteMany,
  onSelectAll,
  totalForView,
  viewKey,
  onRename,
  coverUrl,
  coverLocked,
  onSetCover,
  notify,
  mediaSort,
  onSortChange,
  originButton,
  originBar,
}: {
  activeFolderLabel: string;
  activeIsSystem: boolean;
  count: number;
  folderCount: number;
  items: MediaItem[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  disabled: boolean;
  onDeleteMany: (ids: string[]) => Promise<void>;
  /** Resolve every media id in this view (server-side) for "Select all". */
  onSelectAll: () => Promise<string[]>;
  /** How many photos this view holds in total — the "Select all" count. */
  totalForView: number;
  /** Active folder id — clears the grid's selection when the view changes. */
  viewKey: string;
  onRename: () => void;
  /** Current event cover URL — flags the matching tile in the grid. */
  coverUrl?: string;
  /** The cover can no longer be changed, so the grid stops offering to. */
  coverLocked?: boolean;
  /** Set a grid photo as the event cover. */
  onSetCover: (item: MediaItem) => void | Promise<void>;
  /** Transient status messages (e.g. download progress). */
  notify?: (msg: string) => void;
  /** Display order for this view, driven by `createdAt` (see EventContext). */
  mediaSort: "captured" | "recent" | "oldest";
  onSortChange: (next: "captured" | "recent" | "oldest") => void;
  /** SES-01: the Filter button (null when the event has nothing to filter by). */
  originButton: React.ReactNode;
  /** SES-01: the "Showing … from …" bar, while a filter is active. */
  originBar: React.ReactNode;
}) {
  return (
    <section className="px-6 pb-12 pt-4 sm:px-10">
      <div className="mb-4 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[20px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">{activeIsSystem ? "All media" : activeFolderLabel}</h2>
          {!activeIsSystem && (
            <button
              type="button"
              onClick={onRename}
              aria-label="Rename folder"
              title="Rename folder"
              className="brand-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
            >
              <IconEdit size={14} />
            </button>
          )}
          </div>
          <p className="type-meta mt-0.5">
            {count.toLocaleString("en-IN")} photo{count === 1 ? "" : "s"}
            {activeIsSystem && folderCount > 0 && ` across ${folderCount} folder${folderCount === 1 ? "" : "s"}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {originButton}
          <SortDropdown value={mediaSort} onChange={onSortChange} options={MEDIA_SORT_OPTIONS} />
        </div>
      </div>
      {originBar}
      <MediaGrid
        items={items}
        disabled={disabled}
        onDeleteMany={onDeleteMany}
        onSelectAll={onSelectAll}
        totalForView={totalForView}
        viewKey={viewKey}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        archiveName={activeFolderLabel}
        coverUrl={coverUrl}
        coverLocked={coverLocked}
        onSetCover={onSetCover}
        notify={notify}
      />
    </section>
  );
}

/* ── media sort options ─────────────────────────────────────────── */

/**
 * "Capture time" (the default: the order guests see in the gallery, by the
 * camera's capture time), then "Newest first" / "Oldest first", both driven by `createdAt`. Manual
 * workaround for the upload engine's concurrent, non-sequential uploads,
 * which mean completion order (and thus `createdAt`) doesn't reliably match
 * the original local file order — studio members can flip it here per event.
 */
const MEDIA_SORT_OPTIONS = [
  // The default: the order guests see in the gallery (camera capture time).
  { value: "captured" as const, label: "Capture time" },
  { value: "recent" as const, label: "Newest first" },
  { value: "oldest" as const, label: "Oldest first" },
];

function LoadingBody() {
  return (
    <div className="px-6 py-10 sm:px-10">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="skeleton aspect-square rounded" style={{ animationDelay: `${i * 0.05}s` }} />
        ))}
      </div>
    </div>
  );
}

/* ── edit sheet (name + type + date) ────────────────────────────── */

export function EditMetaSheet({
  initialName,
  initialType,
  initialDate,
  nameLocked = false,
  requestChip: chip,
  decisionLine: decided,
  onRequestChange,
  expiry,
  onSave,
  onClose,
}: {
  initialName: string;
  initialType: string;
  initialDate: number | null;
  /** The name can never change on this event (pay per event). Decided by the
   *  backend from the plan the event was created under, not by whether its
   *  photos have synced: a rename no longer touches the gallery link. */
  nameLocked?: boolean;
  /** Next to the lock: ask for a change, or say one is waiting. */
  requestChip?: ReturnType<typeof requestChip>;
  /** The last decision on a name request, when there is one. */
  decisionLine?: string | null;
  onRequestChange?: () => void;
  /** The stored expiry, on a storage plan event. Undefined on every other
   *  event, which hides the control. `choice` null reads as Never. */
  expiry?: { choice: EventExpiryChoice | null; at: number | null };
  onSave: (next: {
    name: string;
    type: string;
    eventDate: number | null;
    eventExpiry?: EventExpiryInput;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [typeChoice, setTypeChoice] = useState(() => eventTypeFormValue(initialType).choice);
  const [customType, setCustomType] = useState(() => eventTypeFormValue(initialType).custom);
  const [typeError, setTypeError] = useState<string | null>(null);
  const [date, setDate] = useState(initialDate != null ? toDateInput(initialDate) : "");
  const [dateBounds] = useState(() => eventDateBounds());
  // The expiry starts on what is stored (absent reads as Never) and is sent
  // ONLY if the Studio touches it. That matters for the presets: "3 months"
  // sent again would quietly restart its count from today. While untouched,
  // the line underneath names the STORED date; once touched it names the date
  // the new choice would give, counted from today.
  const storedChoice: EventExpiryChoice = expiry?.choice ?? "never";
  const storedAt = storedChoice === "never" ? null : (expiry?.at ?? null);
  const [expiryChoice, setExpiryChoice] = useState<EventExpiryChoice>(storedChoice);
  const [expiryDate, setExpiryDate] = useState(
    storedChoice === "custom" && storedAt != null ? istDateInputOf(storedAt) : "",
  );
  const [expiryTouched, setExpiryTouched] = useState(false);
  const [expiryDateError, setExpiryDateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cardRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
    const card = cardRef.current;
    if (!card) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const f = card.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canSave = name.trim().length > 0 && !saving;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    const customTypeError = typeChoice === OTHER_EVENT_TYPE ? eventTypeError(customType) : null;
    if (customTypeError) {
      setTypeError(customTypeError);
      document.getElementById("edit-event-custom-type")?.focus();
      return;
    }
    // A custom date is checked here with the server's own rule, so a wrong
    // one is marked on its field instead of coming back as a failed save.
    let eventExpiry: EventExpiryInput | undefined;
    if (expiry && expiryTouched) {
      if (expiryChoice === "custom") {
        try {
          resolveEventExpiry({ choice: "custom", date: expiryDate });
        } catch (err) {
          setExpiryDateError(!expiryDate ? "Pick a date" : err instanceof Error ? err.message : "Pick a date");
          return;
        }
        eventExpiry = { choice: "custom", date: expiryDate };
      } else {
        eventExpiry = { choice: expiryChoice };
      }
    }
    setSaving(true);
    setError(null);
    try {
      // Only a CHANGED date is checked, so an event saved before the range
      // existed can still be renamed without first fixing its date.
      const initialDateInput = initialDate != null ? toDateInput(initialDate) : "";
      const dateInput = document.getElementById("edit-event-date") as HTMLInputElement | null;
      const dateError = dateInput?.validity.badInput
        ? UNFINISHED_DATE_MESSAGE
        : date !== initialDateInput
          ? eventDateError(date)
          : null;
      if (dateError) throw new Error(dateError);
      const epoch = date ? new Date(`${date}T00:00:00`).getTime() : NaN;
      await onSave({
        name: name.trim(),
        // No chip chosen: the event's type is still unknown, and stays as it was.
        type: typeChoice === OTHER_EVENT_TYPE ? normalizeEventType(customType) : (typeChoice ?? initialType),
        eventDate: Number.isFinite(epoch) ? epoch : null,
        ...(eventExpiry ? { eventExpiry } : {}),
      });
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : "Could not save changes");
    }
  }

  return (
    <div
      className="fixed inset-0 z-(--layer-dialog) flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-meta-title"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/40 backdrop-blur-[1px]"
      />
      <form
        ref={cardRef}
        onSubmit={submit}
        className="dash-rise relative max-h-[90vh] w-full overflow-y-auto rounded-t-card border border-[var(--color-brand-border)] bg-white p-5 shadow-up sm:w-full sm:max-w-[460px] sm:rounded-card sm:p-6 sm:shadow-menu"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 id="edit-meta-title" className="text-[17px] font-bold tracking-tight text-[var(--color-brand-ink)]">
            Edit event details
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="brand-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
          >
            <IconX size={16} />
          </button>
        </div>

        <label className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--color-brand-ink)]" htmlFor="edit-event-name">
          Event name
          {nameLocked && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-[var(--color-brand-hover)] px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Locked
            </span>
          )}
          {nameLocked && chip?.kind === "ask" && onRequestChange && (
            <button
              type="button"
              onClick={onRequestChange}
              className="brand-focus rounded-sm px-1 text-[12px] font-semibold text-[var(--color-brand-terracotta-deep)] hover:underline"
            >
              Request change
            </button>
          )}
          {nameLocked && chip?.kind === "waiting" && (
            <span
              title={chip.title}
              className="inline-flex items-center rounded-sm bg-[var(--color-brand-terracotta-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--color-brand-terracotta-deep)]"
            >
              {chip.label}
            </span>
          )}
        </label>
        <input
          id="edit-event-name"
          ref={nameRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={saving || nameLocked}
          title={nameLocked ? "The event name can't be changed on pay per event plans." : undefined}
          className="brand-focus block w-full rounded-field border border-[var(--color-brand-control)] bg-white px-3.5 py-2.5 text-[14px] text-[var(--color-brand-ink)] outline-none disabled:cursor-not-allowed disabled:bg-[var(--color-brand-bg)] disabled:text-[var(--color-brand-muted)]"
        />
        {nameLocked && (
          <p className="mt-1.5 text-[13px] text-[var(--color-brand-body-strong)]">
            The event name can&apos;t be changed on pay per event plans.
            {chip?.kind === "ask" && " You can ask the Vyavasth team to change it."}
          </p>
        )}
        {nameLocked && decided && <p className="type-body mt-1.5">{decided}</p>}
        <div className="mb-4" />

        <span className="mb-2 block text-[12.5px] font-semibold text-[var(--color-brand-ink)]">Event type</span>
        {/* Eight chips. Two columns on a phone, three from 640px: this sheet is
            460px wide at most, and a fourth column leaves a selected
            "Pre-wedding" or "Anniversary" (tick included) no room. */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Event type">
          {EVENT_TYPE_CHOICES.map((t) => {
            const active = t === typeChoice;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => setTypeChoice(t)}
                disabled={saving}
                className={`brand-focus inline-flex items-center justify-center gap-1.5 rounded-field px-3 py-2.5 text-[13px] transition-colors ${
                  active
                    ? "border border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)] font-semibold text-[var(--color-brand-terracotta-deep)]"
                    : "border border-[var(--color-brand-border)] bg-white font-medium text-[var(--color-brand-ink)] hover:border-[var(--color-brand-outline)]"
                }`}
              >
                {active && <IconCheck size={13} />}
                {t}
              </button>
            );
          })}
        </div>
        {typeChoice === OTHER_EVENT_TYPE && (
          <div className="mt-3">
            <label className="mb-1.5 block text-[12.5px] font-semibold text-[var(--color-brand-ink)]" htmlFor="edit-event-custom-type">
              What type of event is it?
            </label>
            <input
              id="edit-event-custom-type"
              value={customType}
              onChange={(e) => {
                setCustomType(e.target.value);
                setTypeError(null);
              }}
              maxLength={EVENT_TYPE_MAX}
              placeholder="e.g. Baby shower"
              autoComplete="off"
              disabled={saving}
              aria-invalid={typeError ? true : undefined}
              aria-describedby="edit-event-custom-type-note"
              className={`brand-focus block w-full rounded-field border bg-white px-3.5 py-2.5 text-[14px] text-[var(--color-brand-ink)] outline-none ${
                typeError ? "border-[var(--color-brand-danger)]" : "border-[var(--color-brand-control)]"
              }`}
            />
            <p
              id="edit-event-custom-type-note"
              className={`mt-1.5 text-[13px] ${typeError ? "text-[var(--color-brand-danger)]" : "text-[var(--color-brand-body-strong)]"}`}
            >
              {typeError ?? "Guests see this on the gallery."}
            </p>
          </div>
        )}
        <div className="mb-4" />

        <label className="mb-1.5 block text-[12.5px] font-semibold text-[var(--color-brand-ink)]" htmlFor="edit-event-date">
          Event date <span className="font-medium text-[var(--color-brand-muted)]">(optional)</span>
        </label>
        <input
          id="edit-event-date"
          type="date"
          value={date}
          min={dateBounds.min}
          max={dateBounds.max}
          onChange={(e) => setDate(e.target.value)}
          disabled={saving}
          className="brand-focus block w-full rounded-field border border-[var(--color-brand-control)] bg-white px-3.5 py-2.5 text-[14px] text-[var(--color-brand-ink)] outline-none"
        />
        {dateInWords(date) && (
          <p aria-live="polite" className="mt-1.5 text-[13px] text-[var(--color-brand-body-strong)]">
            {dateInWords(date)}
          </p>
        )}

        {expiry && (
          <div className="mt-4">
            <EventExpiryField
              choice={expiryChoice}
              date={expiryDate}
              onChoice={(choice) => {
                setExpiryChoice(choice);
                setExpiryTouched(true);
                setExpiryDateError(null);
              }}
              onDate={(next) => {
                setExpiryDate(next);
                setExpiryTouched(true);
                setExpiryDateError(null);
              }}
              outcome={
                expiryTouched
                  ? eventExpiryPreview({ choice: expiryChoice, date: expiryDate })
                  : expiryOutcomeLine(storedAt)
              }
              disabled={saving}
              dateError={expiryDateError ?? undefined}
            />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-3 py-2 text-[12.5px] text-[var(--color-brand-danger)]"
          >
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2.5">
          <Button variant="secondary"
            type="button"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!canSave}
          >
            {saving ? (
              <>
                <Spinner tone="inverse" />
                Saving…
              </>
            ) : (
              "Save"
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}

/* ── cancel summary (§D3) ───────────────────────────────────────── */

/**
 * Shown once a cancelled run has fully settled. Cancelling mid-upload is
 * unnerving — "what happened to the photos that were already going up?" — so
 * this answers it with a number, and closes the loop on the obvious next
 * worry: re-uploading the same folder is safe.
 *
 * `saved` counts only records the backend confirmed (status "saved"), not
 * everything that reached R2, so it can never overstate what's in the gallery.
 */
/**
 * The next queued upload couldn't start. Shown in place of the progress card
 * (nothing is uploading), with every batch still waiting so the studio can see
 * nothing was lost, and the two ways forward.
 */
function QueueStalledCard({
  message,
  pending,
  onRetry,
  onRemove,
}: {
  message: string;
  pending: UploadBatchSummary[];
  onRetry: () => void;
  onRemove: (batchId: string) => void;
}) {
  return (
    <section className="shrink-0 px-3 pt-4 sm:px-10 sm:pt-6">
      <div className="overflow-hidden rounded-card border border-[var(--color-brand-warning)]/40 bg-white">
        <div className="flex flex-col gap-3 bg-[var(--color-brand-warning-soft)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex items-start gap-2.5">
            <IconWarning size={16} className="mt-0.5 shrink-0 text-[var(--color-brand-warning)]" />
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-[var(--color-brand-ink)]">The next upload didn&apos;t start</p>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]">{message}</p>
            </div>
          </div>
          <Button size="touch" className="w-full shrink-0 sm:h-9 sm:w-auto" onClick={onRetry}>
            Try again
          </Button>
        </div>
        <ol>
          {pending.map((b, i) => (
            <li
              key={b.id}
              className="flex items-center gap-3 border-t border-[var(--color-brand-border)] py-2.5 pl-4 pr-1.5 sm:pl-6"
            >
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-bg)] text-[11.5px] font-bold tabular-nums text-[var(--color-brand-muted)]">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-[var(--color-brand-ink)]">{b.label}</div>
                <div className="truncate text-[12px] tabular-nums text-[var(--color-brand-muted)]">
                  {b.photoCount.toLocaleString("en-IN")} photo{b.photoCount === 1 ? "" : "s"} · {batchTierLabel(b.variant)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onRemove(b.id)}
                aria-label={`Remove ${b.label} from the queue`}
                title="Remove from the queue"
                className="brand-focus flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-danger)]"
              >
                <IconX size={15} />
              </button>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function CancelSummaryCard({
  saved,
  clearedQueued,
  onClose,
}: {
  saved: number;
  /** Queued uploads that were cleared along with the stopped one. */
  clearedQueued: number;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-(--layer-dialog) flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-summary-title"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/40 backdrop-blur-[1px]"
      />
      <div className="dash-rise relative max-h-[90vh] w-full overflow-y-auto rounded-t-card border border-[var(--color-brand-border)] bg-white p-5 shadow-up sm:w-full sm:max-w-[420px] sm:rounded-card sm:p-6 sm:shadow-menu">
        <span
          className="mb-3.5 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--color-brand-success-soft)] text-[var(--color-brand-success)]"
          aria-hidden
        >
          <IconCheck size={20} />
        </span>
        <h3 id="cancel-summary-title" className="text-[17px] font-bold tracking-tight text-[var(--color-brand-ink)]">
          Upload stopped
        </h3>
        <p className="mt-1.5 text-[14px] leading-relaxed text-[var(--color-brand-muted)]">
          {saved > 0 ? (
            <>
              <strong className="tabular-nums text-[var(--color-brand-ink)]">
                {saved.toLocaleString("en-IN")} photo{saved === 1 ? "" : "s"}
              </strong>{" "}
              made it into the gallery and {saved === 1 ? "is" : "are"} live for guests. The rest
              weren&apos;t uploaded.
            </>
          ) : (
            <>Nothing was added to the gallery — the upload stopped before any photos landed.</>
          )}
          {clearedQueued > 0 && (
            <>
              {" "}
              {clearedQueued === 1
                ? "The upload that was queued behind it was removed too."
                : `The ${clearedQueued.toLocaleString("en-IN")} uploads queued behind it were removed too.`}
            </>
          )}
        </p>
        <p className="mt-3 rounded-md bg-[var(--color-brand-terracotta-soft)] px-3 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-terracotta-deep)]">
          Pick the same folder again whenever you&apos;re ready — we recognise what&apos;s already
          here and upload only what&apos;s missing. No duplicates.
        </p>
        <div className="mt-5 flex justify-end">
          <Button
            type="button"
            onClick={onClose}
          >
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ── tiny icons + helpers ───────────────────────────────────────── */

function toDateInput(epoch: number): string {
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

