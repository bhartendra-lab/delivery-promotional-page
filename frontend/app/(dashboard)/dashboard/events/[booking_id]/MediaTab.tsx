"use client";

import { exampleFoldersFor } from "@/lib/event-type-copy";
import { DesktopUploadHint } from "@/components/dashboard/DesktopUploadHint";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ApiError, createCustomFolder, deleteCustomFolder, reorderCustomFolders, updateCustomFolder } from "@/lib/api";
import {
  EVENT_TYPES,
  isCountBasedPlan,
  isStorageBasedPlan,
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
import { EventExpiryField } from "@/components/dashboard/EventExpiryField";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FoldersSidebar, InlineFolderInput, type FolderRow } from "@/components/dashboard/FoldersSidebar";
import { UploadModal, type UploadFolderOption, type UploadModalStep } from "./UploadModal";
import { UploadProgress } from "./UploadProgress";
import { MediaGrid } from "./MediaGrid";
import { CoverBanner } from "./CoverBanner";
import { decisionLine, requestChip } from "@/lib/change-request";
import { CoverPositionModal } from "./CoverPositionModal";
import { useEvent, ALL_MEDIA_ID } from "./EventContext";
import { SortDropdown } from "./SortDropdown";
import { OriginFilterBar, OriginFilterButton } from "./OriginFilter";
import { WatermarkReminderDialog } from "./WatermarkReminderDialog";
import { useReminders } from "@/components/dashboard/RemindersProvider";
import { DELIVERY_PREFERENCE_DEFAULTS } from "@/lib/delivery-preferences";
import { MOBILE_UPLOAD_ENABLED } from "@/lib/upload-flags";
import { IconCheck, IconX, IconUpload, IconEdit, IconWarning } from "./icons";
import { Modal } from "@/components/ui/Modal";
import { PhotoCapPanel } from "@/components/billing/PhotoCapPanel";
import type { PhotoCap } from "@/lib/billing-types";
import { UsageChip } from "./UsageChip";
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
    saveMeta,
    saveDeliveryPreferences,
    coverBusy,
    setCoverFromUrl,
    setCoverFromFile,
    setCoverPosition,
    deleteMediaIds,
    selectAllIds,
    changeRequests,
    openChangeRequest,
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
  // Directory (folder) uploads need <input webkitdirectory>, which mobile
  // browsers don't support — steer those to the plain multi-file picker.
  const [dirSupported] = useState(
    () => typeof document === "undefined" || "webkitdirectory" in document.createElement("input"),
  );
  const [editOpen, setEditOpen] = useState(false);
  /** The full cover banner, opened from the cover thumbnail in the header. */
  const [coverOpen, setCoverOpen] = useState(false);
  /* The gear-icon Preferences dialog now lives on the Access & Sharing tab:
     this tab is about FILES, and what a Guest may do with them belongs beside
     the link that lets them in. The upload dialog still carries its own copy of
     the same panel as step 2, for the run being uploaded. */
  /** Set once a cancelled run has fully settled — drives the summary card. */
  const [cancelSummary, setCancelSummary] = useState<{ saved: number } | null>(null);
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

  const folderRows: FolderRow[] = useMemo(() => {
    if (folders.length === 0) return [];
    const allRow: FolderRow = { id: ALL_MEDIA_ID, label: "All Media", count: totalCount, system: true, icon: "images" };
    const userRows: FolderRow[] = folders.map((f) => ({
      id: f._id,
      label: f.name,
      count: folderCounts[f._id] ?? 0,
      visibility: f.visibility,
    }));
    return [allRow, ...userRows];
  }, [folders, totalCount, folderCounts]);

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

  // Both entry points route through this: while `reminderStatus.watermark.
  // should_show` is true, the intent is stashed instead of opened directly
  // and the reminder dialog takes over — Skip commits it straight into the
  // upload modal. `should_show` is `!complete && dismissed_at == null`
  // server-side, so this repeats on every upload attempt until either a
  // preset exists or the studio checks "Don't show this again".
  const openUpload = useCallback(
    (intent: UploadIntent) => {
      if (reminderStatus?.watermark.should_show) {
        setPendingUploadIntent(intent);
      } else {
        setUploadIntent(intent);
      }
    },
    [reminderStatus],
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

  // "Upload photos" on an Events card or the Dashboard lands here with ?upload=1:
  // open the upload dialog once, then drop the flag so a refresh does not reopen it.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || searchParams.get("upload") !== "1") return;
    asked.current = true;
    handleBulkUpload();
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete("upload");
    const qs = rest.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, handleBulkUpload, router, pathname]);

  const handleWatermarkReminderSkip = useCallback(() => {
    if (pendingUploadIntent) setUploadIntent(pendingUploadIntent);
    setPendingUploadIntent(null);
  }, [pendingUploadIntent]);

  const closeUploadModal = useCallback(() => setUploadIntent(null), []);

  // Cancel, then tell the studio exactly where it landed. `savedCount` comes
  // from the engine and counts only photos whose metadata save confirmed — a
  // create-media batch that failed on the way out is not "delivered".
  const handleCancelUpload = useCallback(async () => {
    const { savedCount } = await engine.cancelUpload();
    setCancelSummary({ saved: savedCount });
  }, [engine]);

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
          disabled={activeLocked}
          scrollRef={foldersElRef}
        />
      </div>

      <div ref={mediaScrollRef} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {/* Phones only: a full event uploads more smoothly from a computer. */}
        <DesktopUploadHint />
        {activeLocked && (
          <div className="flex shrink-0 items-center gap-2 border-b border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-6 py-2 text-[12.5px] font-medium text-[var(--color-brand-warning)] sm:px-10">
            <IconWarning size={14} />
            Uploading — carry on working anywhere in the studio, just keep this tab open. Folder edits
            wait until it&apos;s done.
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

        <EventHeader
          meta={meta}
          totalPhotos={totalCount}
          folderCount={folders.length}
          uploadingTotal={engine.progress.photosTotal}
          uploadingFoldersCount={engine.progress.folders.length}
          state={state}
          paused={paused}
          activeIsSystem={activeIsSystem}
          onUploadMore={handleUploadMore}
          onEdit={() => setEditOpen(true)}
          photoCap={photoCap}
          onAddCapacity={() => setCapDialog("room")}
          cover={{
            url: meta.backgroundImage,
            position: meta.backgroundPosition,
            open: coverOpen,
            onToggle: () => {
              // Opening from deep in a long gallery: the banner sits above the
              // header, out of sight, so bring it into view.
              if (!coverOpen) mediaScrollRef.current?.scrollTo({ top: 0 });
              setCoverOpen((v) => !v);
            },
          }}
        />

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
        {state === "empty" && <EmptyUploadCTA onUpload={handleBulkUpload} dirSupported={dirSupported} eventType={meta.type} />}
        {state === "uploading" && (
          <UploadProgress
            progress={engine.progress}
            onCancel={handleCancelUpload}
            onTogglePause={() => (paused ? engine.resume() : pauseUpload())}
            onAddCapacity={() => setCapDialog("paused")}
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
        onStart={(plan) => {
          if (plan.mode === "single") {
            void engine.startUpload({
              files: plan.files,
              targetFolderId: plan.targetFolderId,
              targetFolderName: plan.targetFolderName,
              variant: plan.variant,
              watermark: plan.watermark,
              watermarkPresetId: plan.watermarkPresetId,
            });
          } else {
            void engine.startUpload({
              groups: plan.groups,
              variant: plan.variant,
              watermark: plan.watermark,
              watermarkPresetId: plan.watermarkPresetId,
              existingFolders: folders.map((f) => ({ name: f.name, id: f._id })),
              onFoldersEnsured: (ensured) => {
                setFolders((prev) => {
                  const known = new Set(prev.map((f) => f._id));
                  const additions = ensured
                    .filter((f) => !known.has(f.id))
                    .map((f) => ({
                      _id: f.id,
                      name: f.name,
                      booking_id: bookingId,
                      createdAt: new Date().toISOString(),
                    }));
                  return additions.length > 0 ? [...prev, ...additions] : prev;
                });
              },
            });
          }
        }}
      />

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
                      void handleCancelUpload();
                    },
                  }
                : undefined
            }
          />
        )}
      </Modal>

      {cancelSummary && (
        <CancelSummaryCard saved={cancelSummary.saved} onClose={() => setCancelSummary(null)} />
      )}

      {editOpen && (
        <EditMetaSheet
          initialName={meta.name}
          initialType={meta.type}
          initialDate={meta.eventDate}
          nameLocked={meta.nameLocked === true}
          requestChip={requestChip(changeRequests, "event_name")}
          decisionLine={decisionLine(changeRequests, "event_name")}
          onRequestChange={() => {
            setEditOpen(false);
            openChangeRequest("event_name");
          }}
          // The expiry belongs to storage plan events only, by the event's
          // OWN plan. Absent on every other event, where the sheet shows no
          // expiry control at all.
          expiry={
            isStorageBasedPlan(serviceType)
              ? { choice: meta.expiryChoice ?? null, at: meta.expiryAt ?? null }
              : undefined
          }
          onSave={async (next) => {
            await saveMeta(next);
            setEditOpen(false);
          }}
          onClose={() => setEditOpen(false)}
        />
      )}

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

/* ── header ─────────────────────────────────────────────────────── */

/**
 * One compact row above the photos: cover thumbnail, name, what is in the
 * event, the upload limit (pay per event only) and Upload. It sticks to the
 * top of the scrolling area, so Upload stays in reach in a long gallery. It
 * replaced a tall cover banner plus a large title block, which together pushed
 * the first photo below the middle of a laptop screen.
 */
export function EventHeader({
  meta,
  totalPhotos,
  folderCount,
  uploadingTotal,
  uploadingFoldersCount,
  state,
  paused,
  activeIsSystem,
  onUploadMore,
  onEdit,
  photoCap,
  onAddCapacity,
  cover,
}: {
  /** Photo cap of a pay-per-event event; null on a storage-plan event, which shows no chip. */
  photoCap: PhotoCap | null;
  onAddCapacity: () => void;
  meta: { name: string; type: string; eventDate: number | null };
  totalPhotos: number;
  folderCount: number;
  uploadingTotal: number;
  uploadingFoldersCount: number;
  state: "loading" | "uploading" | "populated" | "empty";
  paused: boolean;
  activeIsSystem: boolean;
  onUploadMore: () => void;
  /** Opens the edit-event-details sheet. */
  onEdit: () => void;
  /** The cover thumbnail, which opens and closes the full cover banner. */
  cover: { url?: string; position?: string; open: boolean; onToggle: () => void };
}) {
  const dateLabel = meta.eventDate != null ? formatDate(meta.eventDate) : null;

  let status = "No photos yet";
  if (state === "loading") status = "Loading…";
  else if (state === "uploading")
    status = paused
      ? `Paused · ${uploadingFoldersCount} folder${uploadingFoldersCount === 1 ? "" : "s"}`
      : `Importing ${uploadingTotal.toLocaleString("en-IN")} photos · ${uploadingFoldersCount} folder${uploadingFoldersCount === 1 ? "" : "s"}`;
  else if (state === "populated")
    status = `${totalPhotos.toLocaleString("en-IN")} photo${totalPhotos === 1 ? "" : "s"} in ${folderCount} folder${folderCount === 1 ? "" : "s"}`;
  const details = [meta.type, dateLabel, status].filter(Boolean).join(" · ");

  return (
    <section className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-[var(--color-brand-border)] bg-white px-4 py-3 sm:px-6">
      {state !== "loading" && (
        <button
          type="button"
          onClick={cover.onToggle}
          aria-expanded={cover.open}
          aria-label={cover.open ? "Hide cover photo" : "Show cover photo"}
          title={cover.open ? "Hide cover photo" : "Cover photo"}
          className="brand-focus relative h-11 w-16 shrink-0 overflow-hidden rounded-field border border-[var(--color-brand-border)]"
          style={
            cover.url
              ? { backgroundImage: `url(${cover.url})`, backgroundSize: "cover", backgroundPosition: cover.position || "center" }
              : { backgroundImage: "repeating-linear-gradient(45deg, #C9AFA0 0 8px, #9E8475 8px 16px)" }
          }
        >
          {!cover.url && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-[11px] font-semibold text-white">
              Cover
            </span>
          )}
        </button>
      )}

      {/* A floor for the name, so a narrow screen wraps the chip and Upload
          onto their own line instead of squeezing the name to a letter. */}
      <div className="min-w-[180px] flex-1">
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="truncate text-[19px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">{meta.name}</h1>
          {state !== "loading" && (
            <button
              type="button"
              onClick={onEdit}
              aria-label="Edit event details"
              title="Edit event details"
              className="brand-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
            >
              <IconEdit size={14} />
            </button>
          )}
          {state === "uploading" && (
            <span
              className="ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-[2px] text-[11px] font-semibold"
              style={{
                background: paused ? "var(--color-brand-hover)" : "var(--color-brand-terracotta-soft)",
                color: paused ? "var(--color-brand-muted)" : "var(--color-brand-terracotta)",
              }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${paused ? "" : "brand-blink"}`}
                style={{ background: paused ? "var(--color-brand-muted)" : "var(--color-brand-terracotta)" }}
              />
              {paused ? "Paused" : "Uploading"}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[13px] text-[var(--color-brand-body-strong)]">{details}</p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {photoCap && state !== "loading" && <UsageChip cap={photoCap} onAddCapacity={onAddCapacity} />}
        {state === "populated" && (
          <span className={MOBILE_UPLOAD_ENABLED ? "contents" : "hidden md:contents"}>
            <Button
              size="sm"
              onClick={onUploadMore}
              title={activeIsSystem ? "You'll choose a folder to upload into" : undefined}
            >
              <IconUpload size={14} />
              Upload
            </Button>
          </span>
        )}
      </div>
      {state === "populated" && !MOBILE_UPLOAD_ENABLED && (
        <p className="basis-full text-[13px] leading-relaxed text-[var(--color-brand-body-strong)] md:hidden">
          Upload works best on desktop. Open this page on your laptop to add photos.
        </p>
      )}
    </section>
  );
}

function EmptyUploadCTA({
  onUpload,
  dirSupported,
  eventType,
}: {
  onUpload: () => void;
  dirSupported: boolean;
  eventType: string;
}) {
  const [first, second, third] = exampleFoldersFor(eventType);
  return (
    <div className="mx-6 my-8 flex flex-col items-center gap-3.5 rounded-card border-2 border-dashed border-[var(--color-brand-outline)] bg-white px-8 py-12 text-center sm:mx-10">
      <div className="inline-flex h-16 w-16 items-center justify-center rounded-card bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
        <IconUpload size={30} />
      </div>
      <h3 className="text-[20px] font-bold tracking-tight text-[var(--color-brand-ink)]">Upload media to get started</h3>
      <p className="max-w-[480px] text-[14px] leading-relaxed text-[var(--color-brand-muted)]">
        {dirSupported ? (
          <>
            Drop in a folder of photos. We&apos;ll preserve any subfolders so your gallery stays organised by {first},
            {second}, {third} and so on.
          </>
        ) : (
          <>
            Add photos to this event to get started. Folder uploads that keep your subfolders organised are available
            on desktop.
          </>
        )}
      </p>
      <span className={MOBILE_UPLOAD_ENABLED ? "contents" : "hidden md:contents"}>
        <Button size="touch" onClick={onUpload} className="mt-1.5 px-5">
          <IconUpload size={16} />
          {dirSupported ? "Upload media" : "Add photos"}
        </Button>
      </span>
      {!MOBILE_UPLOAD_ENABLED && (
        <span className="mt-1.5 text-[14px] leading-relaxed text-[var(--color-brand-muted)] md:hidden">Upload works best on desktop. Open this page on your laptop to add photos.</span>
      )}
      <div className="mt-1 text-[13px] text-[var(--color-brand-body-strong)]">JPG · PNG · HEIC · WebP · no size limit</div>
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
    <section className="px-6 pb-12 pt-6 sm:px-10">
      <div className="mb-4 flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-baseline">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="text-[17px] font-bold tracking-tight text-[var(--color-brand-ink)]">{activeFolderLabel}</h2>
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
          <span className="text-[13px] text-[var(--color-brand-body-strong)]">
            {count.toLocaleString("en-IN")} photo{count === 1 ? "" : "s"}
            {activeIsSystem && folderCount > 0 && (
              <>
                {" "}
                · across {folderCount} folder{folderCount === 1 ? "" : "s"}
              </>
            )}
          </span>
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

function EditMetaSheet({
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
  const [type, setType] = useState(initialType);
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
        type,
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
        {/* Seven chips. Two columns on a phone, three from 640px: this sheet is
            460px wide at most, and a fourth column leaves a selected
            "Pre-wedding" or "Anniversary" (tick included) no room. */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="Event type">
          {EVENT_TYPES.map((t) => {
            const active = t === type;
            return (
              <button
                key={t}
                type="button"
                aria-pressed={active}
                onClick={() => setType(t)}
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
function CancelSummaryCard({ saved, onClose }: { saved: number; onClose: () => void }) {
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

function formatDate(epoch: number): string {
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function toDateInput(epoch: number): string {
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return "";
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

