"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureFolders, listResumableRecords } from "@/lib/r2-upload/engine";
import { getUploadEngine } from "@/lib/r2-upload/registry";
import type { EngineProgress, UploadInput, UploadRecord } from "@/lib/r2-upload/types";
import type { UploadVariant } from "@/lib/r2-upload/compressor";
import { sessionWatermarkOf } from "@/lib/r2-upload/session-watermark";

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
   * Start a fresh run. Three modes:
   *  - `groups`: pre-resolved `{ name, files }[]` — folders auto-created by name.
   *  - `targetFolderId`: single-folder mode — every file goes to one existing
   *    folder, no subfolder parsing.
   *  - `files` only (legacy): subfolder structure is parsed from
   *    `webkitRelativePath`.
   */
  startUpload: (args: {
    files?: File[];
    groups?: Array<{ name: string; files: File[] }>;
    existingFolders?: Array<{ name: string; id: string }>;
    targetFolderId?: string;
    targetFolderName?: string;
    /** The run's quality tier, chosen in the upload modal. Fixed for the run. */
    variant?: UploadVariant;
    /** Stamp the studio's default watermark on this run's photos. On unless false. Fixed for the run. */
    watermark?: boolean;
    /** The watermark preset to stamp; null = the default. Fixed for the run. */
    watermarkPresetId?: string | null;
    /**
     * Fired synchronously once folder ids are resolved (created or reused),
     * before the (potentially long) upload run itself. Lets the caller merge
     * newly-created folders into its own folder list immediately, so a second
     * upload started moments later — before any debounced DB reload lands —
     * already sees them and doesn't re-create the same folder.
     */
    onFoldersEnsured?: (folders: Array<{ id: string; name: string }>) => void;
  }) => Promise<void>;
  /**
   * Cancel the in-flight run; flushes create-media for completed uploads first.
   * Resolves with how many photos are confirmed in the gallery, for the
   * post-cancel summary.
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
        const list = await listResumableRecords(bookingId);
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
  }, [bookingId, engine]);

  // Refresh persisted lists when a run finishes — not on every progress tick.
  const wasEngineActiveRef = useRef(false);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      listResumableRecords(bookingId)
        .then((list) => {
          if (!alive) return;
          setResumableRecords(list.filter((r) => r.status === "uploaded"));
          setFailed(list.filter((r) => r.status === "failed"));
          setSessionWatermark(sessionWatermarkOf(list));
        })
        .catch(() => {
          if (!alive) return;
          setResumableRecords([]);
          setFailed([]);
          setSessionWatermark(null);
        });
    };

    const isActive = progress.isUploading || progress.isSavingMetadata;
    if (wasEngineActiveRef.current && !isActive) refresh();
    wasEngineActiveRef.current = isActive;

    return () => {
      alive = false;
    };
  }, [bookingId, progress.isUploading, progress.isSavingMetadata]);

  // beforeunload guard while uploading
  useEffect(() => {
    if (!progress.isUploading && !progress.isSavingMetadata) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Upload in progress. Leaving will pause the upload.";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [progress.isUploading, progress.isSavingMetadata]);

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
    async ({
      files,
      groups,
      existingFolders = [],
      targetFolderId,
      targetFolderName,
      variant = "2560",
      watermark = true,
      watermarkPresetId = null,
      onFoldersEnsured,
    }: {
      files?: File[];
      groups?: Array<{ name: string; files: File[] }>;
      existingFolders?: Array<{ name: string; id: string }>;
      targetFolderId?: string;
      targetFolderName?: string;
      variant?: UploadVariant;
      watermark?: boolean;
      watermarkPresetId?: string | null;
      onFoldersEnsured?: (folders: Array<{ id: string; name: string }>) => void;
    }) => {
      console.log("[upload:start] plan", {
        mode: targetFolderId ? "single-folder" : "grouped",
        rawFileCount: files?.length ?? 0,
        groups: groups?.map((g) => ({ name: g.name, count: g.files.length })),
        targetFolderId,
        targetFolderName,
        variant,
        watermark,
      });

      // Single-folder mode: every image goes to one already-created folder,
      // no subfolder parsing.
      if (targetFolderId) {
        const source = files ?? (groups ?? []).flatMap((g) => g.files);
        const cleanFiles = filterImages(source);
        if (cleanFiles.length === 0) return;
        const inputs: UploadInput[] = cleanFiles.map((file) => ({
          file,
          customFolderId: targetFolderId,
          folderName: targetFolderName ?? "Folder",
        }));
        await engine.run(inputs, variant, watermark, watermarkPresetId);
        return;
      }

      // Grouped mode: caller pre-resolved `{ name, files }[]` (folder picker,
      // mixed-folder resolution, or direct-image naming). Fall back to parsing
      // subfolder structure from `files` if no groups were supplied.
      const resolvedGroups = (groups ?? groupByFirstSubfolder(filterImages(files ?? [])))
        .map((g) => ({ name: g.name, files: filterImages(g.files) }))
        .filter((g) => g.files.length > 0);
      if (resolvedGroups.length === 0) return;

      // Pre-seed the name→id map with folders that already exist on the server
      // so we don't create duplicates on re-uploads.
      const seed = new Map<string, string>();
      for (const f of existingFolders) seed.set(f.name, f.id);
      // Ensure folder records exist for each detected folder name.
      const folderIdByName = await ensureFolders(
        bookingId,
        resolvedGroups.map((g) => g.name),
        seed,
      );
      // Report newly-created folders back to the caller *before* the (possibly
      // long) upload run, so its own folder list is up to date immediately —
      // a second upload started moments later reuses these instead of
      // re-creating them.
      if (onFoldersEnsured) {
        const knownIds = new Set(existingFolders.map((f) => f.id));
        const newlyEnsured = resolvedGroups
          .map((g) => ({ id: folderIdByName.get(g.name), name: g.name }))
          .filter((f): f is { id: string; name: string } => !!f.id && !knownIds.has(f.id));
        if (newlyEnsured.length > 0) onFoldersEnsured(newlyEnsured);
      }
      const inputs: UploadInput[] = [];
      for (const g of resolvedGroups) {
        const cfId = folderIdByName.get(g.name);
        if (!cfId) continue;
        for (const file of g.files) {
          inputs.push({ file, customFolderId: cfId, folderName: g.name });
        }
      }
      await engine.run(inputs, variant, watermark, watermarkPresetId);
    },
    [engine, bookingId],
  );

  const cancelUpload = useCallback(() => engine.cancel(), [engine]);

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
      startUpload,
      cancelUpload,
      pause,
      resume,
      uploadCover,
      setOutOfSync,
      resumePendingMetadata,
      retryMetadataSave,
      resumeAfterPhotoCap,
      retryFailed,
      resetPersisted,
      onMediaUploaded,
      onMetadataSaved,
    }),
    [progress, failed, resumableRecords, sessionWatermark, startUpload, cancelUpload, pause, resume, uploadCover, setOutOfSync, resumePendingMetadata, retryMetadataSave, resumeAfterPhotoCap, retryFailed, resetPersisted, onMediaUploaded, onMetadataSaved],
  );
}

/* ── helpers ────────────────────────────────────────────────────── */

// Camera RAW formats can't be displayed in the browser and are huge — block
// them at the engine boundary too (the modal also filters, this is defence in
// depth for any caller that bypasses the modal).
const RAW_EXTENSIONS =
  /\.(raw|cr2|cr3|nef|nrw|arw|srf|sr2|orf|rw2|dng|raf|3fr|kdc|mef|mrw|pef|ptx|r3d|rwl|srw|x3f|erf|fff|iiq)$/i;

/** macOS AppleDouble sidecar files (`._foo.jpg`) and other dotfiles aren't real
 *  images — they carry an image extension but no decodable pixel data. */
function isJunkFile(name: string): boolean {
  const base = name.split("/").pop() ?? name;
  return base.startsWith("._") || base === ".DS_Store" || base.startsWith(".");
}

/**
 * Defence in depth for any caller that bypasses the upload modal. The modal
 * does its own filtering and is the one that surfaces a skipped count to the
 * user; here we only log a summary, so a silent drop at this boundary is still
 * traceable.
 */
function filterImages(files: File[]): File[] {
  const kept = files.filter((f) => {
    if (isJunkFile(f.name)) {
      console.warn("[upload:filter] skipping macOS sidecar/dotfile", { name: f.name, type: f.type || "(no type)", sizeMB: (f.size / 1024 / 1024).toFixed(2) });
      return false;
    }
    if (RAW_EXTENSIONS.test(f.name)) {
      console.warn("[upload:filter] skipping RAW file", { name: f.name, type: f.type, sizeMB: (f.size / 1024 / 1024).toFixed(2) });
      return false;
    }
    const keep = f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|gif|webp)$/i.test(f.name);
    if (!keep) {
      console.warn("[upload:filter] skipping non-image file", { name: f.name, type: f.type || "(no type)", sizeMB: (f.size / 1024 / 1024).toFixed(2) });
    }
    return keep;
  });
  const skipped = files.length - kept.length;
  if (skipped > 0) {
    console.warn(`[upload:filter] ${skipped} of ${files.length} file(s) skipped at the engine boundary`);
  }
  return kept;
}

type Group = { name: string; files: File[] };

function groupByFirstSubfolder(files: File[]): Group[] {
  const map = new Map<string, File[]>();
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
    const parts = rel.split("/").filter(Boolean);
    // parts[0] = parent folder; parts[1] (if present) = subfolder.
    const sub =
      parts.length >= 3
        ? parts[1] // has subfolder → use subfolder name
        : parts.length >= 2
          ? parts[0] // flat folder selected → use the folder's own name
          : "Uncategorised"; // bare filename, no path (shouldn't happen with webkitdirectory)
    const bucket = map.get(sub) ?? [];
    bucket.push(f);
    map.set(sub, bucket);
  }
  return Array.from(map.entries()).map(([name, files]) => ({ name, files }));
}
