"use client";

/**
 * The one orchestration of a bulk download, shared by the guest gallery and the
 * studio dashboard.
 *
 * Sequence, and the ordering constraint that shapes all of it:
 *
 *   click "Download"        → resolve the selection (may paginate a whole
 *                             gallery) and compute a plan
 *   modal shows the plan    → exact size, method, alerts, tier selector
 *   click "Download N …"    → open the picker INSIDE that gesture, then run
 *
 * The picker must be called inside a click gesture, before any `await` that
 * could expire the user activation. That is why the selection is resolved and
 * the plan settled BEFORE the modal's confirm button exists — including the
 * `selectAll` case, which is a mode rather than a list and has to be paginated
 * into concrete items first. The old code opened the save dialog first and
 * paginated after, because it had no modal to resolve in; the modal moves that
 * work earlier, which is strictly safer for the activation and lets the plan
 * show an exact size.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  batchPartName,
  countSkippable,
  DirectoryRefusedError,
  fetchShareSet,
  holdWakeLock,
  openDirectoryTarget,
  openZipTarget,
  runDirectoryDownload,
  runNativeDownloads,
  runZipDownload,
  scanExisting,
  type ArchiveUrlResolver,
  type DownloadProgress,
  type EngineResult,
  type FsDirHandle,
} from "./engines.ts";
import { recallDownloadFolder, rememberDownloadFolder, reuseDownloadFolder } from "./handles.ts";
import {
  concurrencyForTier,
  planDownload,
  sanitiseFilename,
  type DownloadAlert,
  type DownloadPlan,
  type DownloadTier,
  type PlanItem,
  type PlanSource,
} from "./plan.ts";
import {
  downloadEnvironment,
  rememberPickersRefused,
  type DownloadEnvironment,
} from "./capability.ts";
import { createRunTotals } from "./run-totals.ts";
import { describeError, type DownloadFailure } from "./failure.ts";
import { shareFiles } from "./share.ts";
import { canDownloadNatively, triggerNativeDownload } from "../media-actions.ts";

/** Whether this page can still offer the "Save File" picker after the folder
 *  picker failed — the streamed ZIP needs no memory ceiling. */
function hasSaveFilePicker(): boolean {
  return typeof window !== "undefined" && typeof (window as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function";
}

export type DownloadRequest = {
  /** Booking this download belongs to — keys the remembered target folder. */
  bookingId: string;
  /** Base name for ZIP files, e.g. "Priya & Arjun (412 photos)". */
  baseName: string;
  /**
   * Resolve the selection into concrete items. May paginate; receives an abort
   * signal so cancelling during a whole-gallery walk stops it. Called once,
   * before the plan is shown — never inside the confirm gesture.
   */
  resolveSources: (signal: AbortSignal) => Promise<PlanSource[]>;
  /** Whether this viewer may choose an archive tier at all (server-derived). */
  archiveAccess: boolean;
  /** Mints archive URLs. Required whenever `archiveAccess` is true. */
  resolveArchiveUrls?: ArchiveUrlResolver;
};

/** `ready` is `share` only: the set is fetched and waiting for the tap that
 *  opens the share sheet. */
export type PartState = "pending" | "active" | "ready" | "done" | "failed";

export type DownloadFlowState = {
  open: boolean;
  phase: "resolving" | "plan" | "running" | "finished";
  /** The tier the guest picked. */
  tier: DownloadTier;
  /** True when SOMETHING in this selection has an unwatermarked copy and this
   *  viewer may have it — i.e. whether to render the tier selector at all. The
   *  tiers actually involved live on the plan (`plan.archiveTiers`), because a
   *  selection can span upload runs and carry both. */
  offersArchive: boolean;
  plan: DownloadPlan | null;
  env: DownloadEnvironment;
  /** Alerts to render: the plan's, plus any the engine added after the picker. */
  alerts: DownloadAlert[];
  progress: DownloadProgress | null;
  partStates: PartState[];
  /** Set once the run ends. */
  result: (EngineResult & { partial?: boolean }) | null;
  error: string | null;
  /** Name of the folder this booking was last downloaded into, when the
   *  `directory` method is in play and the guest hasn't asked to change it.
   *  Offered rather than silently reused — saving into a folder the guest
   *  picked weeks ago without saying so is not a nice surprise. */
  rememberedFolder: string | null;
  /**
   * Photos this run did not save that the browser's own download manager can
   * still fetch, one by one — set after a run that threw or lost photos, on a
   * browser that hands downloads to a real download manager. Null otherwise.
   */
  rescue: { count: number } | null;
};

const IDLE_ENV: DownloadEnvironment = { capability: "memoryZip", memoryCap: 0, ios: false };

/**
 * Does anything in this selection have an unwatermarked copy?
 *
 * Only a yes/no: WHICH tiers are involved is the plan's business, because the
 * quality tier is chosen per upload run and one selection routinely spans
 * several. An earlier version returned the first tier it saw and offered that
 * one alone, which meant the option a guest was shown depended on the grid's
 * sort order, and the photos from every other run were quietly downgraded.
 *
 * A selection where nothing has an archive object offers no selector at all and
 * behaves exactly as it did before the tiers existed.
 */
function hasAnyArchive(sources: PlanSource[]): boolean {
  return sources.some(
    (source) => source.archiveVariant === "4096" || source.archiveVariant === "original",
  );
}

export function useDownloadFlow({
  onFailure,
}: {
  /**
   * Told about every way a run can go wrong: the selection failing to resolve,
   * a run that throws, and a run that finishes having lost some photos. Never
   * told about a cancel — stopping a download is an outcome, not a failure.
   */
  onFailure?: (failure: DownloadFailure) => void;
} = {}) {
  const [request, setRequest] = useState<DownloadRequest | null>(null);
  const [sources, setSources] = useState<PlanSource[] | null>(null);
  const [tier, setTier] = useState<DownloadTier>("2560");
  const [phase, setPhase] = useState<DownloadFlowState["phase"]>("resolving");
  const [extraAlerts, setExtraAlerts] = useState<DownloadAlert[]>([]);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [partStates, setPartStates] = useState<PartState[]>([]);
  const [result, setResult] = useState<DownloadFlowState["result"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [rememberedFolder, setRememberedFolder] = useState<string | null>(null);
  // Media ids the last run did not save — see `rescue`.
  const [rescueIds, setRescueIds] = useState<string[]>([]);
  // Probed once per flow rather than per render: the answer cannot change while
  // a modal is open, and `downloadEnvironment` touches `navigator`.
  const [env, setEnv] = useState<DownloadEnvironment>(IDLE_ENV);

  const abort = useRef<AbortController | null>(null);
  const releaseWakeLock = useRef<(() => void) | null>(null);
  // Running totals across batched parts, which are separate engine runs.
  const totals = useRef({ saved: 0, skipped: 0, failed: 0 });
  // The same, by photo: a split ZIP is several runs, and the session record
  // needs the failed photos of all of them.
  const byPhoto = useRef(createRunTotals());
  // Read through a ref so a caller passing an inline function doesn't rebuild
  // every callback below on each render.
  // `share` only: each fetched set, held until the Guest taps to save it.
  const readySets = useRef(new Map<number, File[]>());
  const onFailureRef = useRef(onFailure);
  useEffect(() => {
    onFailureRef.current = onFailure;
  }, [onFailure]);

  const offersArchive = useMemo(
    () => Boolean(request?.archiveAccess && sources && hasAnyArchive(sources)),
    [request?.archiveAccess, sources],
  );

  const plan = useMemo(() => {
    if (!sources) return null;
    return planDownload({
      items: sources,
      tier,
      capability: env.capability,
      memoryCap: env.memoryCap,
    });
  }, [sources, tier, env]);

  const stopWakeLock = useCallback(() => {
    releaseWakeLock.current?.();
    releaseWakeLock.current = null;
  }, []);

  const close = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    readySets.current.clear();
    stopWakeLock();
    setRequest(null);
    setSources(null);
    setRememberedFolder(null);
    setRescueIds([]);
    setExtraAlerts([]);
    setProgress(null);
    setPartStates([]);
    setResult(null);
    setError(null);
    setTier("2560");
    setPhase("resolving");
  }, [stopWakeLock]);

  /** Open the pre-flight for a selection. Mandatory in front of every bulk
   *  download — the single-photo lightbox path does not come through here. */
  const start = useCallback(
    async (next: DownloadRequest) => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      totals.current = { saved: 0, skipped: 0, failed: 0 };
      byPhoto.current = createRunTotals();
      readySets.current.clear();
      setRequest(next);
      setSources(null);
      setTier("2560");
      setPhase("resolving");
      setExtraAlerts([]);
      setProgress(null);
      setPartStates([]);
      setResult(null);
      setError(null);
      setRememberedFolder(null);
      setRescueIds([]);
      setEnv(downloadEnvironment());
      try {
        // Read-only: this does NOT request permission. Asking for it outside a
        // user gesture either fails silently or prompts at a moment the guest
        // cannot explain — the confirm click re-requests it.
        void recallDownloadFolder(next.bookingId).then((handle) => {
          if (!ctrl.signal.aborted) setRememberedFolder(handle?.name ?? null);
        });
        const resolved = await next.resolveSources(ctrl.signal);
        if (ctrl.signal.aborted) return;
        setSources(resolved);
        setPhase("plan");
      } catch (err) {
        if (ctrl.signal.aborted) return;
        console.warn("[download] could not resolve the selection", err);
        onFailureRef.current?.({ kind: "bulk", stage: "prepare", error: describeError(err) });
        setError("Couldn't prepare this download. Please try again.");
        setSources([]);
        setPhase("plan");
      }
    },
    [],
  );

  /** Run one engine invocation and fold its counters into the running totals.
   *  `items` is what this invocation was asked to save — a batched part is
   *  only its own photos — so the rescue list can be kept exact. */
  const runEngine = useCallback(
    async (run: () => Promise<EngineResult>, items: PlanItem[]): Promise<EngineResult> => {
      const ids = new Set(items.map((item) => item.mediaId));
      let outcome: EngineResult;
      try {
        outcome = await run();
      } catch (err) {
        // A cancel that surfaces as a throw is still a cancel.
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        byPhoto.current.add([...ids], null);
        // Nothing from this invocation reached the Guest (a ZIP that died
        // mid-build saves nothing), so every one of its photos is still owed.
        // A folder refusal is excluded: the flow re-plans that as a ZIP.
        if (!(err instanceof DirectoryRefusedError)) {
          setRescueIds((prev) => [...prev.filter((id) => !ids.has(id)), ...ids]);
        }
        onFailureRef.current?.({
          kind: "bulk",
          stage: "run",
          error: describeError(err),
          method: plan?.method,
          tier: plan?.tier,
          total: plan?.items.length,
          // Re-planned as a ZIP by the caller: the guest is not left stuck.
          recovered: err instanceof DirectoryRefusedError,
        });
        throw err;
      }
      if (!outcome.aborted) byPhoto.current.add([...ids], outcome);
      totals.current = {
        saved: totals.current.saved + outcome.saved,
        skipped: totals.current.skipped + outcome.skipped,
        failed: totals.current.failed + outcome.failed,
      };
      if (!outcome.aborted) {
        const missing = outcome.failedIds ?? [];
        setRescueIds((prev) => [...prev.filter((id) => !ids.has(id)), ...missing]);
      }
      if (outcome.failed > 0 && !outcome.aborted) {
        onFailureRef.current?.({
          kind: "bulk",
          stage: "partial",
          reasons: outcome.failureReasons,
          url: outcome.failedUrl,
          method: plan?.method,
          tier: plan?.tier,
          total: outcome.saved + outcome.skipped + outcome.failed,
          saved: outcome.saved,
          skipped: outcome.skipped,
          failed: outcome.failed,
        });
      }
      return outcome;
    },
    [plan],
  );

  const finish = useCallback(
    (outcome: EngineResult, partial = false) => {
      stopWakeLock();
      setResult({ ...outcome, ...totals.current, partial });
      setPhase("finished");
    },
    [stopWakeLock],
  );

  /**
   * `share`: fetch one set and park it as `ready`. Nothing is saved yet — the
   * share sheet needs its own tap (see `share.ts`), which `saveShareSet` takes.
   */
  const prepareShareSet = useCallback(
    async (index: number, signal: AbortSignal) => {
      if (!plan || !request || plan.method !== "share") return;
      setError(null);
      setPartStates((prev) => prev.map((s, i) => (i === index ? "active" : s)));
      try {
        const outcome = await fetchShareSet({
          items: plan.batches[index],
          concurrency: concurrencyForTier(plan.tier),
          resolveArchiveUrls: plan.tier === "2560" ? undefined : request.resolveArchiveUrls,
          onProgress: setProgress,
          signal,
        });
        if (outcome.aborted || signal.aborted) return;
        totals.current.failed += outcome.failed;
        if (outcome.failed > 0) {
          onFailureRef.current?.({
            kind: "bulk",
            stage: "partial",
            reasons: outcome.failureReasons,
            url: outcome.failedUrl,
            method: plan.method,
            tier: plan.tier,
            total: plan.batches[index].length,
            saved: outcome.saved,
            failed: outcome.failed,
          });
        }
        if (outcome.files.length === 0) {
          setPartStates((prev) => prev.map((s, i) => (i === index ? "failed" : s)));
          setError("Couldn't fetch these photos — try again.");
          return;
        }
        readySets.current.set(index, outcome.files);
        setPartStates((prev) => prev.map((s, i) => (i === index ? "ready" : s)));
      } catch (err) {
        if (signal.aborted) return;
        console.warn("[download] share set failed", err);
        onFailureRef.current?.({
          kind: "bulk",
          stage: "run",
          error: describeError(err),
          method: plan.method,
          tier: plan.tier,
          total: plan.batches[index].length,
        });
        setPartStates((prev) => prev.map((s, i) => (i === index ? "failed" : s)));
        setError("Couldn't fetch these photos — try again.");
      }
    },
    [plan, request],
  );

  /**
   * `share`: the tap on a `ready` set. `shareFiles` is reached with no `await`
   * in front of it, which is the whole reason the set was fetched beforehand.
   */
  const saveShareSet = useCallback(
    async (index: number) => {
      const files = readySets.current.get(index);
      if (!plan || plan.method !== "share" || !files) return;
      const signal = (abort.current ??= new AbortController()).signal;
      setError(null);
      try {
        const outcome = await shareFiles(files);
        // Closing the sheet keeps the set ready for another go.
        if (outcome === "dismissed") return;
        if (outcome === "blocked") throw new Error("Share sheet refused the tap");
      } catch (err) {
        console.warn("[download] share sheet failed", err);
        onFailureRef.current?.({
          kind: "bulk",
          stage: "run",
          error: describeError(err),
          method: plan.method,
          tier: plan.tier,
          total: files.length,
        });
        setError("Couldn't open the save sheet — tap to try again.");
        return;
      }
      readySets.current.delete(index);
      totals.current.saved += files.length;
      const nextStates = partStates.map((s, i): PartState => (i === index ? "done" : s));
      setPartStates(nextStates);
      if (nextStates.every((s) => s === "done")) {
        finish({ saved: 0, skipped: 0, failed: 0 });
        return;
      }
      // Fetch the next set while the Guest is still looking at this one.
      const upcoming = nextStates.findIndex((s) => s === "pending");
      if (upcoming !== -1 && !nextStates.includes("active")) void prepareShareSet(upcoming, signal);
    },
    [plan, partStates, finish, prepareShareSet],
  );

  /**
   * The confirm click. Everything that needs the user activation happens before
   * the first `await` that could outlive it — see the module comment.
   */
  const confirm = useCallback(async () => {
    if (!plan || !request || !plan.canProceed) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    const concurrency = concurrencyForTier(plan.tier);
    const resolveArchiveUrls =
      plan.tier === "2560" ? undefined : request.resolveArchiveUrls;
    const base = sanitiseFilename(request.baseName, "gallery");

    if (plan.method === "directory") {
      // A remembered folder still needs a permission prompt, and both that and
      // the picker must ride this gesture. `rememberedFolder` being null means
      // either there is none or the guest asked to choose a different one.
      let dir: FsDirHandle | null = null;
      if (rememberedFolder) {
        dir = await reuseDownloadFolder(request.bookingId);
        // Permission refused, or the folder is gone. Do NOT open the picker
        // now: the permission prompt has used up this tap, and a picker opened
        // without one throws a SecurityError — which used to land the Guest on
        // an in-memory ZIP with no word as to why. One more tap opens it.
        if (!dir) {
          setRememberedFolder(null);
          setError("Tap Download again to choose a folder.");
          return;
        }
      }
      if (!dir) {
        const picked = await openDirectoryTarget();
        if (picked.cancelled) return; // dismissed the dialog: not a failure
        dir = picked.dir;
        // The probe said "directory" but the picker threw (a folder the
        // browser won't hand out, a lost gesture, a cross-origin frame). Fall
        // to the next best method — a ZIP streamed to disk where the "Save
        // File" picker exists, so a desktop is never capped by memory — and
        // say so. Reported, because otherwise this is invisible: the reports
        // only ever showed Chrome on Windows building in-memory ZIPs.
        if (!dir) {
          onFailureRef.current?.({
            kind: "bulk",
            stage: "run",
            error: `Folder picker unavailable: ${describeError(picked.error)}`,
            method: "directory",
            tier: plan.tier,
            total: plan.items.length,
            recovered: true,
          });
          setEnv((prev) => ({ ...prev, capability: hasSaveFilePicker() ? "streamZip" : "memoryZip" }));
          setExtraAlerts([{ id: "FOLDER_UNSUPPORTED", severity: "warning" }]);
          return;
        }
        void rememberDownloadFolder(request.bookingId, dir);
      }
      setPhase("running");
      releaseWakeLock.current = holdWakeLock();
      try {
        // The one alert the pure planner cannot compute: it needs the chosen
        // directory. Appended after the picker resolves and before the first
        // byte is fetched — hence the modal's second render pass.
        const existing = await scanExisting(dir, plan.items);
        const skippable = countSkippable(plan.items, existing);
        if (skippable > 0) {
          setExtraAlerts([{ id: "SKIPPING_EXISTING", severity: "info", count: skippable }]);
        }
        const target = dir;
        const outcome = await runEngine(
          () =>
            runDirectoryDownload({
              dir: target,
              items: plan.items,
              existing,
              resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
            }),
          plan.items,
        );
        finish(outcome, Boolean(outcome.aborted));
      } catch (err) {
        stopWakeLock();
        if (err instanceof DirectoryRefusedError) {
          // The browser offered the folder picker and then refused to save into
          // the folder (Samsung Internet). Retrying would fail identically, so
          // re-plan as a ZIP — remembered, so the next download starts there —
          // and say why the method changed. The guest taps Download once more.
          rememberPickersRefused();
          setEnv(downloadEnvironment());
          setExtraAlerts([{ id: "FOLDER_UNSUPPORTED", severity: "warning" }]);
          setProgress(null);
          setPhase("plan");
          return;
        }
        console.warn("[download] directory run failed", err);
        setError("Download failed — please try again.");
        setPhase("plan");
      }
      return;
    }

    if (plan.method === "streamZip") {
      const { target, cancelled } = await openZipTarget(`${base}.zip`);
      if (cancelled) return;
      setPhase("running");
      releaseWakeLock.current = holdWakeLock();
      try {
        const outcome = await runEngine(
          () =>
            runZipDownload({
              target,
              zipName: `${base}.zip`,
              items: plan.items,
              concurrency,
              resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
            }),
          plan.items,
        );
        finish(outcome, Boolean(outcome.aborted));
      } catch (err) {
        stopWakeLock();
        console.warn("[download] zip run failed", err);
        setError("Download failed — please try again.");
        setPhase("plan");
      }
      return;
    }

    if (plan.method === "memoryZip") {
      setPhase("running");
      releaseWakeLock.current = holdWakeLock();
      try {
        const outcome = await runEngine(
          () =>
            runZipDownload({
              target: null,
              zipName: `${base}.zip`,
              items: plan.items,
              concurrency,
              resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
            }),
          plan.items,
        );
        finish(outcome, Boolean(outcome.aborted));
      } catch (err) {
        stopWakeLock();
        console.warn("[download] zip run failed", err);
        setError("Download failed — please try again.");
        setPhase("plan");
      }
      return;
    }

    if (plan.method === "share") {
      // The first set starts fetching on this click; every set after it is
      // fetched as the one before is saved, and each is saved by its own tap.
      setPartStates(plan.batches.map(() => "pending"));
      setPhase("running");
      releaseWakeLock.current = holdWakeLock();
      void prepareShareSet(0, ctrl.signal);
      return;
    }

    if (plan.method === "batchedZip") {
      // Parts are never chained automatically: browsers block repeated
      // automatic downloads, and a guest who did not click loses track of what
      // actually saved. The modal becomes the part list; each part is a click.
      setPartStates(plan.batches.map(() => "pending"));
      setPhase("running");
      releaseWakeLock.current = holdWakeLock();
    }
  }, [plan, request, rememberedFolder, runEngine, finish, stopWakeLock, prepareShareSet]);

  /** "Choose a different folder" — drops the remembered target for this run
   *  only. The handle stays in IndexedDB until a new one replaces it. */
  const forgetRememberedFolder = useCallback(() => setRememberedFolder(null), []);

  /** Download one part of a `batchedZip` run, or act on one set of a `share`
   *  run: save it when it is ready, fetch it again when it failed. */
  const downloadPart = useCallback(
    async (index: number) => {
      if (plan?.method === "share") {
        if (partStates[index] === "ready") await saveShareSet(index);
        else if (partStates[index] === "failed" || partStates[index] === "pending") {
          await prepareShareSet(index, (abort.current ??= new AbortController()).signal);
        }
        return;
      }
      if (!plan || !request || plan.method !== "batchedZip") return;
      if (partStates[index] === "active" || partStates[index] === "done") return;
      const ctrl = abort.current ?? new AbortController();
      abort.current = ctrl;
      const base = sanitiseFilename(request.baseName, "gallery");
      setPartStates((prev) => prev.map((s, i) => (i === index ? "active" : s)));
      try {
        const outcome = await runEngine(
          () =>
            runZipDownload({
              target: null,
              zipName: batchPartName(base, index, plan.batches.length),
              items: plan.batches[index],
              concurrency: concurrencyForTier(plan.tier),
              resolveArchiveUrls: plan.tier === "2560" ? undefined : request.resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
            }),
          plan.batches[index],
        );
        const state: PartState = outcome.aborted ? "pending" : "done";
        const nextStates = partStates.map((s, i) => (i === index ? state : s));
        setPartStates(nextStates);
        if (nextStates.every((s) => s === "done")) {
          const { failedIds, failureReasons, failedUrl } = byPhoto.current.summary();
          finish({ ...outcome, failedIds, failureReasons, failedUrl });
        }
      } catch (err) {
        console.warn("[download] part failed", err);
        setPartStates((prev) => prev.map((s, i) => (i === index ? "failed" : s)));
        setError("That part failed — try it again.");
      }
    },
    [plan, request, partStates, runEngine, finish, saveShareSet, prepareShareSet],
  );

  /**
   * The rescue: hand every photo the run did not save to the browser's own
   * download manager, one by one. Offered after a run that threw (a ZIP that
   * died saves nothing, so that is the whole selection) or that lost photos.
   * Must be called from the tap on the offer — the first hand-off rides it.
   */
  const saveOneByOne = useCallback(async () => {
    if (!plan || !request || rescueIds.length === 0) return;
    const wanted = new Set(rescueIds);
    const items = plan.items.filter((item) => wanted.has(item.mediaId));
    if (items.length === 0) return;
    const ctrl = new AbortController();
    abort.current = ctrl;
    setError(null);
    setProgress(null);
    setPhase("running");
    releaseWakeLock.current = holdWakeLock();
    try {
      const outcome = await runNativeDownloads({
        items,
        resolveArchiveUrls: plan.tier === "2560" ? undefined : request.resolveArchiveUrls,
        onProgress: setProgress,
        signal: ctrl.signal,
        trigger: triggerNativeDownload,
      });
      setRescueIds([]);
      stopWakeLock();
      const handedOff = outcome.handedOff ?? 0;
      setResult({
        ...outcome,
        saved: totals.current.saved,
        skipped: totals.current.skipped,
        // The photos just handed off are no longer "couldn't be fetched".
        failed: Math.max(0, totals.current.failed - handedOff),
        handedOff,
        partial: Boolean(outcome.aborted),
      });
      setPhase("finished");
    } catch (err) {
      stopWakeLock();
      console.warn("[download] one-by-one hand-off failed", err);
      setError("Couldn't hand the photos to your browser — please try again.");
      setPhase("finished");
    }
  }, [plan, request, rescueIds, stopWakeLock]);

  const cancel = useCallback(() => {
    abort.current?.abort();
    readySets.current.clear();
    stopWakeLock();
    if (phase === "running") {
      setResult({ ...totals.current, aborted: true, partial: true });
      setPhase("finished");
    }
  }, [phase, stopWakeLock]);

  // A refresh or a closed tab discards everything fetched so far — the archive
  // only exists in this page. The browser owns the wording; all we control is
  // that it fires.
  useEffect(() => {
    if (phase !== "running") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
      return "";
    };
    const onPageHide = () => abort.current?.abort();
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [phase]);

  // Never leave a wake lock held by an unmounted flow.
  useEffect(() => () => releaseWakeLock.current?.(), []);

  const state: DownloadFlowState = {
    open: request !== null,
    phase,
    tier,
    offersArchive,
    plan,
    env,
    alerts: [...(plan?.alerts ?? []), ...extraAlerts],
    progress,
    partStates,
    result,
    error,
    rememberedFolder: plan?.method === "directory" ? rememberedFolder : null,
    // Not on iOS: a download there files into Files or navigates the gallery
    // away (see share.ts) — the share sheet is the save path, not this.
    rescue:
      rescueIds.length > 0 && phase !== "running" && !env.ios && canDownloadNatively()
        ? { count: rescueIds.length }
        : null,
  };

  return {
    state,
    start,
    close,
    confirm,
    cancel,
    setTier,
    downloadPart,
    forgetRememberedFolder,
    saveOneByOne,
  };
}

export type DownloadFlow = ReturnType<typeof useDownloadFlow>;
