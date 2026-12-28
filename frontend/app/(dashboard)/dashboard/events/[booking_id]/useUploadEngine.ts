"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { UploadOutcome } from "@/lib/r2-upload/engine";
import { getUploadEngine } from "@/lib/r2-upload/registry";
import type { EngineProgress, UploadRecord } from "@/lib/r2-upload/types";
import type { UploadVariant } from "@/lib/r2-upload/compressor";
import { sessionWatermarkOf } from "@/lib/r2-upload/session-watermark";
import {
  EMPTY_QUEUE,
  groupByFirstSubfolder,
  type UploadBatchPlan,
  type UploadBatchSummary,
  type UploadQueueState,
} from "@/lib/r2-upload/upload-queue";

export type UploadEngineHook = {
  progress: EngineProgress;
  /** Files that hit max retries — surface for manual retry in the UI. */
  failed: UploadRecord[];
  /** Records that uploaded successfully but whose metadata save errored. */
  resumableRecords: UploadRecord[];
  /**
   * The "Allow watermark" choice of this event's unfinished upload, read from
   * the records it left in IndexedDB so it survives a reload; null when nothing
   * is unfinished (or the records predate the choice). The upload dialog opens
   * on it, so continuing a session does not quietly switch the mark back on.
   */
  sessionWatermark: boolean | null;
  /**
   * The batches waiting behind the running one, and the one running now.
   * Batches run one at a time, in the order they were added.
   */
  queue: UploadQueueState;
  /**
   * Add an upload batch. It starts at once when nothing is uploading, and
   * otherwise waits its turn — the studio can pick and add the next camera's
   * photos while the current one uploads. Three modes:
   *  - `groups`: pre-resolved `{ name, files }[]` — folders auto-created by name.
   *  - `targetFolderId`: single-folder mode — every file goes to one existing
   *    folder, no subfolder parsing.
   *  - `files` only (legacy): subfolder structure is parsed from
   *    `webkitRelativePath`.
   * Returns the batch as the queue shows it, or null when nothing in it can upload.
   */
  startUpload: (args: {
    files?: File[];
    groups?: Array<{ name: string; files: File[] }>;
    existingFolders?: Array<{ name: string; id: string }>;
    targetFolderId?: string;
    targetFolderName?: string;
    /** The batch's quality tier, chosen in the upload modal. Fixed for the batch. */
    variant?: UploadVariant;
    /** Stamp the studio's default watermark on this batch's photos. On unless false. Fixed for the batch. */
    watermark?: boolean;
    /** The watermark preset to stamp; null = the default. Fixed for the batch. */
    watermarkPresetId?: string | null;
    /** Upload units the dialog priced the batch at (pay per event), for later batches' limit check. */
    capUnits?: number | null;
    /** The dialog's size estimate for the batch in GB (storage plans), likewise. */
    estimateGB?: number | null;
  }) => UploadBatchSummary | null;
  /** Stop the running batch only; the next queued batch starts once it has settled. */
  cancelAndStartNext: () => Promise<{ savedCount: number }>;
  /** Take a waiting batch out of the queue. */
  removeQueued: (batchId: string) => void;
  /** Try again to start a batch that could not start. */
  retryQueue: () => void;
  /**
   * Subscribe to folders a batch created just before it started uploading
   * (it may start long after the dialog that added it closed).
   */
  onFoldersEnsured: (fn: ((folders: Array<{ id: string; name: string }>) => void) | null) => void;
  /**
   * Cancel the in-flight run AND every batch queued behind it; flushes
   * create-media for completed uploads first. Resolves with how many photos
   * are confirmed in the gallery, for the post-cancel summary.
   */
  cancelUpload: () => Promise<{ savedCount: number }>;
  /** Pause the active run — new work stops, in-flight chunks settle, state persists. */
  pause: () => void;
  /** Resume a paused run from exactly where it left off (no re-upload). */
  resume: () => void;
  /** Upload a cover image via the same pipeline; returns its R2 public URL. */
  uploadCover: (file: File) => Promise<string>;
  /** Tag subsequent metadata saves as out-of-sync with a published gallery. */
  setOutOfSync: (value: boolean) => void;
  /** Resume create-media for uploaded rows left after an interrupt (also on mount). */
  resumePendingMetadata: () => Promise<void>;
  /** Re-run the batch create-media call after a transient backend error. */
  retryMetadataSave: () => Promise<void>;
  /**
   * Carry on after the event's photo cap was raised: resumes a run that paused
   * on the limit, or saves the rows a finished run could not. Call it only
   * once the cap has actually grown, or the server refuses again.
   */
  resumeAfterPhotoCap: () => Promise<void>;
  /** Re-compress + re-upload one previously-failed file (user picks again). */
  retryFailed: (recordId: string, file: File) => Promise<void>;
  /** How the uploads just run went: the engine's own account, not browser storage's. */
  getOutcome: () => UploadOutcome;
  /** Wipe persisted state for this booking. */
  resetPersisted: () => Promise<void>;
  /** Subscribe to "image uploaded" events (live grid prepend). */
  onMediaUploaded: (fn: ((publicUrl: string, customFolderId: string) => void) | null) => void;
  /** Subscribe to create-media chunk successes (canonical DB refresh). */
  onMetadataSaved: (fn: ((count: number) => void) | null) => void;
};

export function useUploadEngine(bookingId: string): UploadEngineHook {
  // The engine lives in a module-level registry keyed by bookingId, so it
  // survives route changes: navigating away from booking A and back re-attaches
  // to the same instance (and its live/paused run). `getUploadEngine` returns a
  // stable reference for a given bookingId, so it's safe in effect deps.
  const engine = getUploadEngine(bookingId);

  const [progress, setProgress] = useState<EngineProgress>(engine.getState());
  const [failed, setFailed] = useState<UploadRecord[]>([]);
  const [resumableRecords, setResumableRecords] = useState<UploadRecord[]>([]);
  const [sessionWatermark, setSessionWatermark] = useState<boolean | null>(null);
  const externalListenerRef = useRef<((url: string, cf: string) => void) | null>(null);
  const metadataSavedListenerRef = useRef<((count: number) => void) | null>(null);

  // Subscribe to engine state changes
  useEffect(() => {
    const unsub = engine.subscribe((s) => setProgress(s));
    return () => {
      unsub();
    };
  }, [engine]);

  // …and to its queue of batches. An external store read: the engine outlives
  // this component, and the queue may have moved while it was unmounted.
  const subscribeQueue = useCallback((onChange: () => void) => engine.subscribeQueue(() => onChange()), [engine]);
  const getQueue = useCallback(() => engine.getQueue(), [engine]);
  const queue: UploadQueueState = useSyncExternalStore(subscribeQueue, getQueue, () => EMPTY_QUEUE);

  const foldersEnsuredListenerRef = useRef<((folders: Array<{ id: string; name: string }>) => void) | null>(null);
  useEffect(() => {
    return engine.onFoldersEnsured((folders) => foldersEnsuredListenerRef.current?.(folders));
  }, [engine]);

  // Wire engine's "uploaded" events to an external listener (used to update the live grid).
  useEffect(() => {
    const unsub = engine.onUploaded((url, cf) => {
      externalListenerRef.current?.(url, cf);
    });
    return () => unsub();
  }, [engine]);

  useEffect(() => {
    const unsub = engine.onMetadataSaved((count) => {
      metadataSavedListenerRef.current?.(count);
    });
    return () => unsub();
  }, [engine]);

  // The engine resolves the studio's default watermark preset itself, at the
  // start of every run (see `prepareWatermark`). It used to be fetched here on
  // mount and pushed in — but the engine is module-level and outlives this
  // component, so that snapshot went stale the moment a preset was added or
  // re-defaulted while the page was open, and the run silently baked in the
  // wrong mark or none at all.

  // On mount: if a prior run left uploaded-but-unsaved rows in IDB (tab close,
  // crash, cancel), flush them to create-media without re-uploading.
  const autoResumeStartedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      if (autoResumeStartedRef.current) return;
      try {
        const list = await engine.listResumable();
        if (!alive) return;
        const uploaded = list.filter((r) => r.status === "uploaded");
        setResumableRecords(uploaded);
        setFailed(list.filter((r) => r.status === "failed"));
        setSessionWatermark(sessionWatermarkOf(list));
        const state = engine.getState();
        if (uploaded.length > 0 && !state.isUploading && !state.isSavingMetadata) {
          autoResumeStartedRef.current = true;
          await engine.resumePendingMetadata();
        }
      } catch {
        if (!alive) return;
        setResumableRecords([]);
        setFailed([]);
        setSessionWatermark(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [engine]);

  // Refresh persisted lists when a run finishes — not on every progress tick.
  const wasEngineActiveRef = useRef(false);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void engine.listResumable().then((list) => {
        if (!alive) return;
        setResumableRecords(list.filter((r) => r.status === "uploaded"));
        setFailed(list.filter((r) => r.status === "failed"));
        setSessionWatermark(sessionWatermarkOf(list));
      });
    };

    const isActive = progress.isUploading || progress.isSavingMetadata;
    if (wasEngineActiveRef.current && !isActive) refresh();
    wasEngineActiveRef.current = isActive;

    return () => {
      alive = false;
    };
  }, [engine, progress.isUploading, progress.isSavingMetadata]);

  // beforeunload guard while uploading — and while batches are queued, which
  // a reload loses outright (a browser gives back no picked file after one).
  const hasQueued = queue.pending.length > 0;
  useEffect(() => {
    if (!progress.isUploading && !progress.isSavingMetadata && !hasQueued) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = hasQueued
        ? "Uploads are queued. Leaving will drop the queued uploads."
        : "Upload in progress. Leaving will pause the upload.";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [progress.isUploading, progress.isSavingMetadata, hasQueued]);

  /**
   * Hold a screen wake lock for the duration of a run.
   *
   * An archive-tier run is measured in hours, and a machine that sleeps halfway
   * through stops uploading — the run survives (it resumes per part), but the
   * studio comes back to an upload that made no progress while they were away.
   *
   * The lock is released by the browser whenever the tab is hidden, so it is
   * re-acquired on `visibilitychange` rather than assumed to persist. Every call
   * is wrapped: the API is absent in some browsers (and on insecure origins),
   * and a policy can refuse the request outright. None of that may break a run.
   */
  useEffect(() => {
    const active = progress.isUploading || progress.isSavingMetadata;
    if (!active) return;
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;

    let released = false;
    let sentinel: WakeLockSentinel | null = null;

    const acquire = async () => {
      if (released || document.visibilityState !== "visible") return;
      try {
        sentinel = await navigator.wakeLock.request("screen");
      } catch (err) {
        // Not fatal, and not worth a user-facing warning: the run continues,
        // it just can't stop the machine sleeping.
        console.warn("[upload:wakelock] could not acquire", err);
      }
    };

    // The browser drops the lock when the tab is hidden; take it back on return.
    const onVisibility = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel?.release().catch(() => {
        /* already released by the browser — nothing to do */
      });
    };
  }, [progress.isUploading, progress.isSavingMetadata]);

  const startUpload = useCallback(
    ({
      files,
      groups,
      existingFolders = [],
      targetFolderId,
      targetFolderName,
      variant = "2560",
      watermark = true,
      watermarkPresetId = null,
      capUnits = null,
      estimateGB = null,
    }: Parameters<UploadEngineHook["startUpload"]>[0]): UploadBatchSummary | null => {
      const shared = { variant, watermark, watermarkPresetId, capUnits, estimateGB };
      // Single-folder mode: every image goes to one already-created folder,
      // no subfolder parsing.
      const plan: UploadBatchPlan = targetFolderId
        ? {
            mode: "single",
            files: files ?? (groups ?? []).flatMap((g) => g.files),
            targetFolderId,
            targetFolderName: targetFolderName ?? "Folder",
            ...shared,
          }
        : {
            // Grouped mode: caller pre-resolved `{ name, files }[]` (folder
            // picker, mixed-folder resolution, or direct-image naming). Fall
            // back to parsing subfolder structure from `files`.
            mode: "grouped",
            groups: groups ?? groupByFirstSubfolder(files ?? []),
            // Folders that already exist on the server, so a batch reuses them
            // instead of creating duplicates.
            existingFolders,
            ...shared,
          };
      console.log("[upload:start] plan", {
        mode: plan.mode,
        groups: plan.mode === "grouped" ? plan.groups.map((g) => ({ name: g.name, count: g.files.length })) : undefined,
        count: plan.mode === "single" ? plan.files.length : undefined,
        targetFolderId,
        variant,
        watermark,
        queuedBehind: engine.getQueue().pending.length + (engine.getQueue().current ? 1 : 0),
      });
      return engine.enqueue(plan);
    },
    [engine],
  );

  const cancelUpload = useCallback(() => engine.cancel(), [engine]);
  const cancelAndStartNext = useCallback(() => engine.cancelAndStartNext(), [engine]);
  const removeQueued = useCallback((batchId: string) => engine.removeQueued(batchId), [engine]);
  const retryQueue = useCallback(() => engine.retryQueue(), [engine]);
  const onFoldersEnsured = useCallback(
    (fn: ((folders: Array<{ id: string; name: string }>) => void) | null) => {
      foldersEnsuredListenerRef.current = fn;
    },
    [],
  );

  const pause = useCallback(() => {
    engine.pause();
  }, [engine]);

  const resume = useCallback(() => {
    engine.resume();
  }, [engine]);

  const uploadCover = useCallback(
    (file: File) => engine.uploadCover(file),
    [engine],
  );

  const setOutOfSync = useCallback(
    (value: boolean) => engine.setOutOfSync(value),
    [engine],
  );

  const resumePendingMetadata = useCallback(async () => {
    await engine.resumePendingMetadata();
  }, [engine]);

  const retryMetadataSave = useCallback(async () => {
    await engine.retryMetadataSave();
  }, [engine]);

  const resumeAfterPhotoCap = useCallback(async () => {
    await engine.resumeAfterPhotoCap();
  }, [engine]);

  const retryFailed = useCallback(
    async (recordId: string, file: File) => {
      await engine.retryFailed(recordId, file);
    },
    [engine],
  );

  const getOutcome = useCallback(() => engine.getOutcome(), [engine]);

  const resetPersisted = useCallback(async () => {
    await engine.resetPersisted();
  }, [engine]);

  const onMediaUploaded = useCallback((fn: ((url: string, cf: string) => void) | null) => {
    externalListenerRef.current = fn;
  }, []);

  const onMetadataSaved = useCallback((fn: ((count: number) => void) | null) => {
    metadataSavedListenerRef.current = fn;
  }, []);

  return useMemo(
    () => ({
      progress,
      failed,
      resumableRecords,
      sessionWatermark,
      queue,
      startUpload,
      cancelUpload,
      cancelAndStartNext,
      removeQueued,
      retryQueue,
      onFoldersEnsured,
      pause,
      resume,
      uploadCover,
      setOutOfSync,
      resumePendingMetadata,
      retryMetadataSave,
      resumeAfterPhotoCap,
      retryFailed,
      getOutcome,
      resetPersisted,
      onMediaUploaded,
      onMetadataSaved,
    }),
    [progress, failed, resumableRecords, sessionWatermark, queue, startUpload, cancelUpload, cancelAndStartNext, removeQueued, retryQueue, onFoldersEnsured, pause, resume, uploadCover, setOutOfSync, resumePendingMetadata, retryMetadataSave, resumeAfterPhotoCap, retryFailed, getOutcome, resetPersisted, onMediaUploaded, onMetadataSaved],
  );
}
