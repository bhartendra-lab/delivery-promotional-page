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
 *
 * When a method stops working the flow moves to `recovery`: the guest is told
 * what was saved and offered other ways to save the rest, each on a tap of its
 * own. Nothing here opens a picker by itself after a failure.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  batchPartName,
  fetchShareSet,
  holdWakeLock,
  openDirectoryTarget,
  openZipTarget,
  runNativeDownloads,
  runZipDownload,
  type ArchiveUrlResolver,
  type DownloadProgress,
  type EngineResult,
  type FsDirHandle,
  type SettledNames,
} from "./engines.ts";
import { isPermissionRefusal, StepError } from "./failure-step.ts";
import { runFolderAttempt } from "./folder-run.ts";
import { createPickerTurns } from "./picker-turn.ts";
import {
  forgetDownloadFolder,
  recallDownloadFolder,
  rememberDownloadFolder,
  reuseDownloadFolder,
} from "./handles.ts";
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
  forgetFolderRefusal,
  pickersHere,
  rememberFolderRefusal,
  type DownloadEnvironment,
} from "./capability.ts";
import { offerRecovery, recoveryCopy, recoveryKind, type Recovery, type RecoveryKind } from "./recovery.ts";
import { createRunTotals, type RunPart, type RunTotals } from "./run-totals.ts";
import { bulkOutcome } from "./session-outcome.ts";
import type { SessionTracker } from "./session-tracker.ts";
import { describeError, type DownloadFailure } from "./failure.ts";
import { shareFiles } from "./share.ts";
import { canDownloadNatively, triggerNativeDownload } from "../media-actions.ts";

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
  /** `recovery`: a method stopped working and the guest is choosing another. */
  phase: "resolving" | "plan" | "running" | "recovery" | "finished";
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
   * Photos the browser's own download manager can still fetch, one by one: after
   * a run that threw or lost photos, or for a selection too large for any ZIP,
   * on a browser that hands downloads to a real download manager. Null otherwise.
   */
  rescue: { count: number } | null;
  /** What to say and offer in the `recovery` phase. */
  recovery: (Recovery & ReturnType<typeof recoveryCopy>) | null;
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

/** How the next method reads in a failure report. */
const movedToLabel = (plan: DownloadPlan) => (plan.method === "directory" ? "another folder" : plan.method);

const mediaIds = (items: PlanItem[]) => items.map((item) => item.mediaId);

export function useDownloadFlow({
  onFailure,
  sessions,
}: {
  /**
   * Told about every way a run can go wrong: the selection failing to resolve,
   * a run that throws, and a run that finishes having lost some photos. Never
   * told about a cancel — stopping a download is an outcome, not a failure.
   */
  onFailure?: (failure: DownloadFailure) => void;
  /** Records each method that runs. The guest gallery passes one; the studio
   *  dashboard keeps no record. */
  sessions?: SessionTracker;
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
  // The plan being carried out, once the guest has moved to a method other than
  // the first one planned. It covers only the photos still to save.
  const [forced, setForced] = useState<DownloadPlan | null>(null);
  const [recovery, setRecovery] = useState<DownloadFlowState["recovery"]>(null);
  // Media ids the last run did not save — see `rescue`.
  const [rescueIds, setRescueIds] = useState<string[]>([]);
  // Probed once per flow rather than per render: the answer cannot change while
  // a modal is open, and `downloadEnvironment` touches `navigator`.
  const [env, setEnv] = useState<DownloadEnvironment>(IDLE_ENV);

  const abort = useRef<AbortController | null>(null);
  const releaseWakeLock = useRef<(() => void) | null>(null);
  // Everything saved and still owed since the guest opened this download, over
  // every method. What the modal counts from, and what the next method is given.
  const overall = useRef<RunTotals | null>(null);
  // The same for the method running now: one session record is one method.
  const attempt = useRef(createRunTotals());
  // Identifies the attempt whose session is open, so an engine that settles late
  // cannot finish the session of the download after it.
  const attemptOf = useRef<AbortController | null>(null);
  const activeEngines = useRef(0);
  const settledNames = useRef<SettledNames | undefined>(undefined);
  const permissionRefused = useRef(false);
  const diskZipFailed = useRef(false);
  // Keeps a double tap from asking for two pickers at once.
  const [pickerTurns] = useState(createPickerTurns);
  // A method's failure, held until the guest's next move says whether they went
  // on to another one.
  const heldReport = useRef<DownloadFailure | null>(null);
  // Read through a ref so a caller passing an inline function doesn't rebuild
  // every callback below on each render.
  // `share` only: each fetched set, held until the Guest taps to save it.
  const readySets = useRef(new Map<number, File[]>());
  const shareOutcomes = useRef(new Map<number, EngineResult>());
  const onFailureRef = useRef(onFailure);
  const sessionsRef = useRef(sessions);
  useEffect(() => {
    onFailureRef.current = onFailure;
    sessionsRef.current = sessions;
  }, [onFailure, sessions]);

  const offersArchive = useMemo(
    () => Boolean(request?.archiveAccess && sources && hasAnyArchive(sources)),
    [request?.archiveAccess, sources],
  );

  const planned = useMemo(() => {
    if (!sources) return null;
    return planDownload({
      items: sources,
      tier,
      capability: env.capability,
      memoryCap: env.memoryCap,
    });
  }, [sources, tier, env]);
  const plan = forced ?? planned;

  const stopWakeLock = useCallback(() => {
    releaseWakeLock.current?.();
    releaseWakeLock.current = null;
  }, []);

  const sendHeldReport = useCallback((movedTo: string | null, leaving = false) => {
    const failure = heldReport.current;
    heldReport.current = null;
    if (failure) onFailureRef.current?.({ ...failure, movedTo, leaving });
  }, []);

  /** Close the running attempt's session: for good, or (`hold`) until the guest
   *  picks another way or leaves. */
  const settleSession = useCallback(
    (
      ctrl: AbortController,
      how: "end" | "hold",
      { aborted, handedOff, error: reason = null }: { aborted?: boolean; handedOff?: number; error?: string | null } = {},
    ) => {
      if (attemptOf.current !== ctrl) return;
      attemptOf.current = null;
      sessionsRef.current?.[how](bulkOutcome({ ...attempt.current.summary(), aborted, handedOff }, reason));
    },
    [],
  );

  /** The guest is gone, or done with this download. */
  const leave = useCallback(
    (leaving = false) => {
      // An engine still winding down closes its own session in a moment, knowing
      // which photos it saved. Only a closing page cannot wait for it.
      const stopped = attemptOf.current?.signal.aborted ? attemptOf.current : null;
      if (stopped && (leaving || activeEngines.current === 0)) settleSession(stopped, "end", { aborted: true });
      sessionsRef.current?.leave();
      sendHeldReport(null, leaving);
    },
    [settleSession, sendHeldReport],
  );

  /** Back to nothing saved and nothing known. */
  const reset = useCallback(() => {
    abort.current?.abort();
    leave();
    abort.current = null;
    overall.current = null;
    settledNames.current = undefined;
    permissionRefused.current = false;
    diskZipFailed.current = false;
    pickerTurns.clear();
    readySets.current.clear();
    shareOutcomes.current.clear();
    setSources(null);
    setForced(null);
    setRecovery(null);
    setRememberedFolder(null);
    setRescueIds([]);
    setExtraAlerts([]);
    setProgress(null);
    setPartStates([]);
    setResult(null);
    setError(null);
    setTier("2560");
    setPhase("resolving");
  }, [leave, pickerTurns]);

  const close = useCallback(() => {
    reset();
    stopWakeLock();
    setRequest(null);
  }, [reset, stopWakeLock]);

  /** Open the pre-flight for a selection. Mandatory in front of every bulk
   *  download — the single-photo lightbox path does not come through here. */
  const start = useCallback(
    async (next: DownloadRequest) => {
      reset();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setRequest(next);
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
    [reset],
  );

  /** A quality may give the same photo another name, so names start over. Only
   *  offered before anything has been saved. */
  const chooseTier = useCallback((next: DownloadTier) => {
    settledNames.current = undefined;
    setTier(next);
  }, []);

  /** A method is starting on `items`. */
  const beginAttempt = useCallback(
    (target: DownloadPlan, items: PlanItem[], { switched = false, movedTo = "" } = {}) => {
      const ctrl = new AbortController();
      const ids = mediaIds(items);
      abort.current = ctrl;
      attemptOf.current = ctrl;
      overall.current ??= createRunTotals(ids);
      attempt.current = createRunTotals(ids);
      sendHeldReport(movedTo || null);
      sessionsRef.current?.begin(ids, switched);
      setForced(target);
      setRecovery(null);
      setRescueIds([]);
      setError(null);
      setProgress(null);
      setPhase("running");
      releaseWakeLock.current?.();
      releaseWakeLock.current = holdWakeLock();
      return ctrl;
    },
    [sendHeldReport],
  );

  const count = useCallback((ids: string[], part: RunPart | null) => {
    overall.current?.add(ids, part);
    attempt.current.add(ids, part);
  }, []);

  /** Run one engine invocation and count it, by photo. `items` is what this
   *  invocation was asked to save — a batched part is only its own photos. */
  const runEngine = useCallback(
    async (
      target: DownloadPlan,
      items: PlanItem[],
      ctrl: AbortController,
      run: () => Promise<EngineResult>,
    ): Promise<EngineResult> => {
      const ids = mediaIds(items);
      const about = { kind: "bulk", method: target.method, tier: target.tier } as const;
      let outcome: EngineResult;
      activeEngines.current += 1;
      try {
        outcome = await run();
      } catch (err) {
        if (!ctrl.signal.aborted) {
          // Nothing from this invocation reached the Guest (a ZIP that died
          // mid-build saves nothing), so every one of its photos is still owed.
          if (attemptOf.current === ctrl) count(ids, null);
          onFailureRef.current?.({ ...about, stage: "run", error: describeError(err), total: target.items.length });
          throw err;
        }
        // A cancel that surfaces as a throw is still a cancel.
        outcome = { saved: 0, skipped: 0, failed: 0, aborted: true, unsavedIds: ids };
      } finally {
        activeEngines.current -= 1;
      }
      if (attemptOf.current === ctrl) {
        count(ids, outcome);
        // Not when the guest has moved on to a different download.
        if (abort.current === ctrl) settledNames.current = outcome.names ?? settledNames.current;
      }
      // A failure of the destination is reported by `recover` instead.
      if (outcome.failed > 0 && !outcome.aborted && !outcome.stopped && !outcome.fileFailedIds?.length) {
        onFailureRef.current?.({
          ...about,
          stage: "partial",
          step: outcome.failedStep,
          reasons: outcome.failureReasons,
          url: outcome.failedUrl,
          total: outcome.saved + outcome.skipped + outcome.failed,
          saved: outcome.saved,
          skipped: outcome.skipped,
          failed: outcome.failed,
        });
      }
      return outcome;
    },
    [count],
  );

  const nativeDownloads = !env.ios && canDownloadNatively();

  /** The run is over: show what was saved. */
  const finish = useCallback(
    (ctrl: AbortController, { aborted = false, handedOff }: { aborted?: boolean; handedOff?: number } = {}) => {
      const summary = (overall.current ?? attempt.current).summary();
      // Lost photos may still be rescued by the browser's own downloads.
      const rescuable = !aborted && summary.unsavedIds.length > 0;
      settleSession(ctrl, rescuable && nativeDownloads ? "hold" : "end", { aborted, handedOff });
      if (abort.current !== ctrl) return; // closed, or another download has begun
      stopWakeLock();
      setRescueIds(rescuable ? summary.unsavedIds : []);
      setResult({ ...summary, handedOff, aborted, partial: aborted });
      setPhase("finished");
    },
    [settleSession, stopWakeLock, nativeDownloads],
  );

  /** The run threw: back to the plan, to try it again. */
  const failRun = useCallback(
    (target: DownloadPlan, ctrl: AbortController, err: unknown) => {
      console.warn("[download] run failed", err);
      settleSession(ctrl, nativeDownloads ? "hold" : "end", { error: describeError(err) });
      if (abort.current !== ctrl) return;
      stopWakeLock();
      setRescueIds((overall.current ?? attempt.current).summary().unsavedIds);
      // Still the first plan, with nothing saved: the quality can be changed.
      if (target === planned) setForced(null);
      setError("Download failed — please try again.");
      setPhase("plan");
    },
    [settleSession, stopWakeLock, nativeDownloads, planned],
  );

  /**
   * The destination stopped working. Offer the photos that are left another way,
   * and hold the report and the session record until the guest chooses.
   */
  const recover = useCallback(
    (target: DownloadPlan, ctrl: AbortController | null, failure: EngineResult | StepError) => {
      if (!sources || (target.method !== "directory" && target.method !== "streamZip")) return;
      const method = target.method;
      const outcome = failure instanceof StepError ? null : failure;
      const stopped = outcome?.stopped;
      const kind: RecoveryKind =
        failure instanceof StepError
          ? method === "directory"
            ? "folder"
            : "zip"
          : recoveryKind(method, stopped);
      if (failure instanceof StepError ? failure.step === "open" && isPermissionRefusal(failure.cause) : stopped?.permissionRefused) {
        permissionRefused.current = true;
      }
      if (kind === "zip") diskZipFailed.current = true;

      sendHeldReport(target.method); // an earlier method's: this is where they went
      heldReport.current = {
        kind: "bulk",
        stage: outcome && !stopped ? "partial" : "run",
        step: stopped?.step ?? outcome?.failedStep ?? "open",
        error: stopped?.error ?? (failure instanceof StepError ? `Picker or file unavailable: ${failure.message}` : undefined),
        reasons: outcome?.failureReasons,
        url: outcome?.failedUrl,
        method,
        tier: target.tier,
        total: target.items.length,
        saved: outcome?.saved,
        skipped: outcome?.skipped,
        failed: outcome?.unsavedIds?.length,
      };
      if (ctrl) settleSession(ctrl, "hold");
      if (ctrl && abort.current !== ctrl) return; // closed meanwhile
      stopWakeLock();

      const summary = overall.current?.summary();
      const left = summary ? summary.unsavedIds : mediaIds(target.items);
      const pickers = pickersHere();
      const offer = offerRecovery({
        kind,
        method,
        sources,
        only: new Set(left),
        tier: target.tier,
        memoryCap: env.memoryCap,
        folderPicker: pickers.folder,
        savePicker: pickers.saveFile,
        permissionRefused: permissionRefused.current,
        diskZipFailed: diskZipFailed.current,
        nativeDownloads,
      });
      setRecovery({
        ...offer,
        ...recoveryCopy(offer, {
          saved: summary?.saved ?? 0,
          skipped: summary?.skipped ?? 0,
          folderName: summary?.folderName,
        }),
      });
      setRescueIds(left);
      setProgress(null);
      setExtraAlerts([]);
      setPhase("recovery");
    },
    [sources, env.memoryCap, nativeDownloads, sendHeldReport, settleSession, stopWakeLock],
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
        shareOutcomes.current.set(index, outcome);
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
          count(mediaIds(plan.batches[index]), outcome);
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
    [plan, request, count],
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
      count(mediaIds(plan.batches[index]), shareOutcomes.current.get(index) ?? { saved: files.length, skipped: 0 });
      const nextStates = partStates.map((s, i): PartState => (i === index ? "done" : s));
      setPartStates(nextStates);
      if (nextStates.every((s) => s === "done")) {
        if (abort.current) finish(abort.current);
        return;
      }
      // Fetch the next set while the Guest is still looking at this one.
      const upcoming = nextStates.findIndex((s) => s === "pending");
      if (upcoming !== -1 && !nextStates.includes("active")) void prepareShareSet(upcoming, signal);
    },
    [plan, partStates, count, finish, prepareShareSet],
  );

  /**
   * Carry out a plan. Must be called from a tap: everything that needs the user
   * activation happens before the first `await` that could outlive it — see the
   * module comment.
   */
  const execute = useCallback(
    async (
      target: DownloadPlan,
      { switched = false, movedTo = "", pickFolder = false }: { switched?: boolean; movedTo?: string; pickFolder?: boolean } = {},
    ) => {
      if (!request || !target.canProceed) return;
      const begin = () => beginAttempt(target, target.items, { switched, movedTo });
      const concurrency = concurrencyForTier(target.tier);
      const resolveArchiveUrls = target.tier === "2560" ? undefined : request.resolveArchiveUrls;
      const base = sanitiseFilename(request.baseName, "gallery");
      const bookingId = request.bookingId;

      if (target.method === "directory") {
        // A remembered folder still needs a permission prompt, and both that and
        // the picker must ride this gesture. `rememberedFolder` being null means
        // either there is none or the guest asked to choose a different one.
        const turn = pickerTurns.take();
        if (!turn) return;
        let dir: FsDirHandle | null = null;
        if (rememberedFolder && !pickFolder) {
          dir = await reuseDownloadFolder(bookingId);
          if (!turn.live()) return;
          // Permission refused, or the folder is gone. Do NOT open the picker
          // now: the permission prompt has used up this tap, and a picker opened
          // without one throws a SecurityError. One more tap opens it.
          if (!dir) {
            turn.done();
            setRememberedFolder(null);
            setError("Tap Download again to choose a folder.");
            return;
          }
        }
        if (!dir) {
          const picked = await openDirectoryTarget();
          if (!turn.live()) return;
          turn.done();
          if (picked.cancelled) return; // dismissed the dialog: not a failure
          // The probe said "directory" but the picker threw (a folder the
          // browser won't hand out, a lost gesture, a cross-origin frame).
          if (!picked.dir) {
            recover(target, null, new StepError("open", picked.error ?? new Error("no folder picker")));
            return;
          }
          dir = picked.dir;
        }
        turn.done();
        const folder = dir;
        const ctrl = begin();
        try {
          const outcome = await runEngine(target, target.items, ctrl, () =>
            runFolderAttempt({
              dir: folder,
              items: target.items,
              fixedNames: settledNames.current,
              resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
              onInFolder: (id) => {
                if (attemptOf.current === ctrl) attempt.current.arrived(id);
              },
              // The one alert the pure planner cannot compute: it needs the
              // chosen folder. Hence the modal's second render pass.
              onSkippable: (n) => setExtraAlerts([{ id: "SKIPPING_EXISTING", severity: "info", count: n }]),
              memory: {
                rememberFolder: () => void rememberDownloadFolder(bookingId, folder),
                forgetFolder: () => {
                  setRememberedFolder(null);
                  void forgetDownloadFolder(bookingId);
                },
                rememberRefusal: rememberFolderRefusal,
                forgetRefusal: forgetFolderRefusal,
              },
            }),
          );
          if (!outcome.aborted && (outcome.stopped || outcome.fileFailedIds?.length)) recover(target, ctrl, outcome);
          else finish(ctrl, { aborted: outcome.aborted });
        } catch (err) {
          failRun(target, ctrl, err);
        }
        return;
      }

      if (target.method === "streamZip" || target.method === "memoryZip") {
        const zipName = `${base}.zip`;
        const turn = target.method === "streamZip" ? pickerTurns.take() : null;
        if (target.method === "streamZip" && !turn) return;
        const opened = turn ? await openZipTarget(zipName) : { target: null };
        if (turn && !turn.live()) {
          if ("target" in opened) await opened.target?.abort().catch(() => {});
          return;
        }
        turn?.done();
        if ("cancelled" in opened) return;
        // Never carry on without the file: built in memory instead, this ZIP
        // would ignore the memory cap. `recover` plans one that respects it.
        if ("error" in opened) {
          recover(target, null, opened.error);
          return;
        }
        const ctrl = begin();
        try {
          const outcome = await runEngine(target, target.items, ctrl, () =>
            runZipDownload({
              target: opened.target,
              zipName,
              items: target.items,
              concurrency,
              resolveArchiveUrls,
              onProgress: setProgress,
              signal: ctrl.signal,
            }),
          );
          if (outcome.stopped) recover(target, ctrl, outcome);
          else finish(ctrl, { aborted: outcome.aborted });
        } catch (err) {
          failRun(target, ctrl, err);
        }
        return;
      }

      if (target.method === "share") {
        // The first set starts fetching on this click; every set after it is
        // fetched as the one before is saved, and each is saved by its own tap.
        const ctrl = begin();
        setPartStates(target.batches.map(() => "pending"));
        void prepareShareSet(0, ctrl.signal);
        return;
      }

      if (target.method === "batchedZip") {
        // Parts are never chained automatically: browsers block repeated
        // automatic downloads, and a guest who did not click loses track of what
        // actually saved. The modal becomes the part list; each part is a click.
        begin();
        setPartStates(target.batches.map(() => "pending"));
      }
    },
    [request, rememberedFolder, pickerTurns, beginAttempt, runEngine, finish, failRun, recover, prepareShareSet],
  );

  /** The confirm click on the plan. */
  const confirm = useCallback(async () => {
    if (plan) await execute(plan);
  }, [plan, execute]);

  /** The taps on the recovery screen. After a full disk both simply try the
   *  same method again, so neither counts as a switch. */
  const recoverWith = useCallback(
    async (next: DownloadPlan | null | undefined, pickFolder: boolean) => {
      if (!next || !recovery) return;
      const again = recovery.kind === "diskFull";
      await execute(next, { pickFolder, switched: !again, movedTo: again ? "another try" : movedToLabel(next) });
    },
    [recovery, execute],
  );
  const chooseAnotherFolder = useCallback(() => recoverWith(recovery?.folder, true), [recoverWith, recovery]);
  const saveRestAsZip = useCallback(() => recoverWith(recovery?.zip, false), [recoverWith, recovery]);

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
        const outcome = await runEngine(plan, plan.batches[index], ctrl, () =>
          runZipDownload({
            target: null,
            zipName: batchPartName(base, index, plan.batches.length),
            items: plan.batches[index],
            concurrency: concurrencyForTier(plan.tier),
            resolveArchiveUrls: plan.tier === "2560" ? undefined : request.resolveArchiveUrls,
            onProgress: setProgress,
            signal: ctrl.signal,
          }),
        );
        if (outcome.aborted) {
          finish(ctrl, { aborted: true });
          return;
        }
        const nextStates = partStates.map((s, i): PartState => (i === index ? "done" : s));
        setPartStates(nextStates);
        if (nextStates.every((s) => s === "done")) finish(ctrl);
      } catch (err) {
        console.warn("[download] part failed", err);
        setPartStates((prev) => prev.map((s, i) => (i === index ? "failed" : s)));
        setError("That part failed — try it again.");
      }
    },
    [plan, request, partStates, runEngine, finish, saveShareSet, prepareShareSet],
  );

  // A selection no ZIP on this device can hold was never tried, so it is the
  // whole plan that the browser's own downloads are offered for.
  const tooLarge = phase === "plan" && plan?.method === "blocked";
  const rescueList = useMemo(() => {
    if (!nativeDownloads || phase === "running") return [];
    if (recovery && !recovery.native) return [];
    return tooLarge && plan ? mediaIds(plan.items) : rescueIds;
  }, [nativeDownloads, phase, recovery, tooLarge, plan, rescueIds]);

  /**
   * The rescue: hand photos to the browser's own download manager, one by one.
   * Offered after a run that threw (a ZIP that died saves nothing, so that is
   * the whole selection) or that lost photos, and when no ZIP is possible. Must
   * be called from the tap on the offer — the first hand-off rides it.
   *
   * The page cannot see these downloads finish, so they are only ever described
   * as handed over, never as saved.
   */
  const saveOneByOne = useCallback(async () => {
    if (!plan || !planned || !request || rescueList.length === 0) return;
    const wanted = new Set(rescueList);
    const items = planned.items.filter((item) => wanted.has(item.mediaId));
    if (items.length === 0) return;
    // The first plan's notes are about a folder or a ZIP; neither is involved now.
    const target = { ...plan, alerts: plan.alerts.filter((alert) => alert.id === "LARGE_DOWNLOAD") };
    const ctrl = beginAttempt(target, items, { switched: !tooLarge, movedTo: "browser download manager" });
    let handedOff = 0;
    activeEngines.current += 1;
    try {
      const outcome = await runNativeDownloads({
        items,
        resolveArchiveUrls: plan.tier === "2560" ? undefined : request.resolveArchiveUrls,
        onProgress: setProgress,
        signal: ctrl.signal,
        trigger: (url) => {
          triggerNativeDownload(url);
          handedOff += 1;
        },
      });
      if (attemptOf.current === ctrl) count([...wanted], outcome);
      finish(ctrl, { aborted: outcome.aborted, handedOff });
    } catch (err) {
      console.warn("[download] one-by-one hand-off failed", err);
      if (attemptOf.current === ctrl) count([...wanted], null);
      finish(ctrl, { handedOff });
      setError("Couldn't hand the photos to your browser — please try again.");
    } finally {
      activeEngines.current -= 1;
    }
  }, [plan, planned, request, rescueList, tooLarge, beginAttempt, count, finish]);

  const cancel = useCallback(() => {
    const ctrl = abort.current;
    ctrl?.abort();
    readySets.current.clear();
    stopWakeLock();
    if (phase === "running" && ctrl) {
      // An engine still winding down closes the session itself, with the photos
      // it managed to save; until then this is the best count there is.
      if (activeEngines.current === 0) settleSession(ctrl, "end", { aborted: true });
      setResult({ ...(overall.current ?? attempt.current).summary(), aborted: true, partial: true });
      setPhase("finished");
    }
  }, [phase, stopWakeLock, settleSession]);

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
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [phase]);

  // The page is closing: stop a running download, and record how it stands.
  // From the recovery screen, leaving is the guest's answer.
  useEffect(() => {
    const onPageHide = () => {
      if (phase === "running") abort.current?.abort();
      leave(true);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [phase, leave]);

  // Never leave a wake lock, a report or a session held by an unmounted flow.
  useEffect(
    () => () => {
      releaseWakeLock.current?.();
      leave();
    },
    [leave],
  );

  const state: DownloadFlowState = {
    open: request !== null,
    phase,
    tier,
    // Not once a method has run: the photos already saved are at this quality.
    offersArchive: offersArchive && !forced,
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
    rescue: rescueList.length > 0 ? { count: rescueList.length } : null,
    recovery,
  };

  return {
    state,
    start,
    close,
    confirm,
    cancel,
    setTier: chooseTier,
    downloadPart,
    chooseAnotherFolder,
    saveRestAsZip,
    forgetRememberedFolder,
    saveOneByOne,
  };
}

export type DownloadFlow = ReturnType<typeof useDownloadFlow>;
