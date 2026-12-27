"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { UploadPreviewStrip } from "./UploadPreviewStrip";
import { trackEvent } from "@/lib/analytics";
import { onTouchUploadDevice } from "@/lib/upload-device";
import { photoCountBucket, uploadTierWord } from "@/lib/analytics-params";
import { useChrome } from "@/components/dashboard/ChromeContext";
import { InlineFolderInput } from "@/components/dashboard/FoldersSidebar";
import { isStorageBasedPlan } from "@/lib/types";
import { estimateCompressedGB, formatSizeFromGB } from "@/lib/r2-upload/estimate";
import type { UploadVariant } from "@/lib/r2-upload/compressor";
import {
  changedPreferenceKeys,
  withArchiveDefault,
  type ArchiveTier,
  type DeliveryPreferences,
} from "@/lib/delivery-preferences";
import { DeliveryPreferencesPanel, ToggleRow } from "./DeliveryPreferencesPanel";
import { useCompany } from "@/lib/useCompany";
import { MOBILE_UPLOAD_ENABLED } from "@/lib/upload-flags";
import { getUploadedAndDeletedMediaIds, getUploadedMediaIds, getWatermarkPresets } from "@/lib/api";
import type { WatermarkPreset } from "@/lib/types";
import type { PhotoCap } from "@/lib/billing-types";
import { photoCapOverBy, photoCapWeight4k, uploadUnitsForSelection } from "@/lib/photo-cap";
import { resolveDedup } from "@/lib/r2-upload/dedup";
import {
  analyze as analyzeSelection,
  defaultFolderName,
  filterImages as filterSelectedImages,
  relParts as selectionRelParts,
  type SelectedFile,
} from "@/lib/r2-upload/selection";
import { PhotoCapPanel } from "@/components/billing/PhotoCapPanel";
import { FIRST_UPLOAD_VALIDITY } from "@/lib/event-validity";
import { exampleFoldersFor } from "@/lib/event-type-copy";
import {
  IconUpload,
  IconFolder,
  IconX,
  IconChevronLeft,
  IconMonitor,
  IconWarningCircle,
  IconFolderTree,
  IconClock,
} from "./icons";
import { Button } from "@/components/ui/Button";
import { useDialogLayer } from "@/components/ui/useDialogLayer";
import { Spinner } from "@/components/ui/Spinner";

/** What the modal hands back once the user commits a selection. */
export type UploadPlan = (
  | { mode: "grouped"; groups: Array<{ name: string; files: File[] }> }
  | { mode: "single"; files: File[]; targetFolderId: string; targetFolderName: string }
) & {
  /** The run's quality tier. Fixed for the whole run once it starts. */
  variant: UploadVariant;
  /** Stamp the studio's default watermark on this run's photos. Fixed for the whole run once it starts. */
  watermark: boolean;
  /** The preset to stamp; null = the studio's default preset. */
  watermarkPresetId: string | null;
  /** Upload units this batch was priced at (pay per event), so batches added
   *  behind it are checked against what will be left. Null when uncapped. */
  capUnits?: number | null;
  /** This batch's estimated size in GB (storage plans), likewise. */
  estimateGB?: number | null;
};

/** Uploads already running or queued ahead of the batch being picked. */
export type UploadQueueAhead = {
  /** Batches ahead, the running one included. */
  batches: number;
  /** Photos ahead that are not in the gallery yet. */
  photos: number;
  /** Upload units they will use (pay per event). */
  units: number;
  /** Estimated GB they will add (storage plans). */
  gb: number;
};

/** The three quality tiers, in the order they're offered.
 *
 *  The wording is deliberate and should not be softened. "4K" is a lossy
 *  4096px JPEG, not an archive of the original, and a studio must not come away
 *  believing it has their original files — only "Original file" means the camera
 *  file, byte for byte. That distinction is also why only Original is gated:
 *  it needs a storage plan, and is never offered on a pay per event event. */
const QUALITY_TIERS: Array<{
  value: UploadVariant;
  label: string;
  detail: string;
}> = [
  { value: "2560", label: "HD (2560px)", detail: "" },
  { value: "4096", label: "4K (4096px)", detail: "" },
  { value: "original", label: "Original file", detail: "" },
];

/** What the "Allow watermark" switch covers at each quality tier. The 4K copy
 *  is marked along with the photos guests see; an original is the studio's file
 *  byte for byte, so it never is, whatever the switch says. */
const WATERMARK_HINT: Record<UploadVariant, string> = {
  "2560": "Adds your watermark to the photos guests see.",
  "4096": "Adds your watermark to the photos guests see, and to the 4K copy.",
  original:
    "Adds your watermark to the photos guests see. The original file is never watermarked.",
};

/** A destination folder the picker can send photos to. */
export type UploadFolderOption = { id: string; name: string };

/**
 * Which view the dialog is on.
 *  - "picker" — choose a destination first (Upload more from All Media). An
 *    UNNUMBERED pre-step: it happens before the studio has committed to
 *    uploading anything, so it isn't one of the two counted steps.
 *  - "select" — step 1 of 2, picking files (a folder tab, or the empty-state CTA).
 *  - "preferences" — step 2 of 2, the event's guest delivery preferences. Also
 *    where the storage-plan size estimate is sampled and where an over-quota
 *    selection is blocked — step 1 never gates on storage.
 *
 * `initialStep` only ever receives "picker" or "select"; the dialog never opens
 * directly on "preferences".
 */
export type UploadModalStep = "picker" | "select" | "preferences";

type Props = {
  open: boolean;
  onClose: () => void;
  onStart: (plan: UploadPlan) => void;
  /** Step the dialog opens on. Defaults to going straight to file selection. */
  initialStep?: UploadModalStep;
  /** Pre-selected destination for single-folder mode (opening on "select"). */
  initialTarget?: UploadFolderOption | null;
  /**
   * Open directly into the import-with-subfolders flow (hides "Or select
   * photos"). Ignored once a single-folder destination is chosen.
   */
  initialFolderOnly?: boolean;
  /** Existing folders offered as destinations in the picker step. */
  folders: UploadFolderOption[];
  /**
   * Create a folder from the picker's inline "+ New folder" chip. Resolves with
   * the created (or reused) folder so we can drop straight into uploading to
   * it; resolves null if the create failed — the caller owns the error toast.
   */
  onCreateFolder: (name: string) => Promise<UploadFolderOption | null>;
  /** Current saved, event-scoped preferences — seeds the Preferences step. */
  preferences: DeliveryPreferences;
  /**
   * Persist changed preferences. Awaited before the upload starts, so a batch
   * never goes live under preferences the studio thought they had changed.
   * Rejects on failure; the dialog keeps the studio on step 2.
   */
  onSavePreferences: (next: DeliveryPreferences) => Promise<void>;
  /** Every archive tier this event's EXISTING photos carry; empty when they are
   *  all HD. Only used to decide what the Downloads step shows — the tier
   *  selected for THIS run is folded in on top. */
  bookingArchiveTiers?: ArchiveTier[];
  /** The tier this event's LAST upload run used. Seeds the quality selector so
   *  the studio decides once per event; null before the first upload. */
  bookingUploadTier?: UploadVariant | null;
  bookingId: string;
  /**
   * Photo cap of a pay-per-event event; null for a storage-plan event, in
   * which case none of the cap logic below runs and the dialog behaves exactly
   * as it always has.
   */
  photoCap: PhotoCap | null;
  /**
   * This event has an upload limit (pay per event). True as soon as the
   * booking's plan says so, even before `photoCap` has loaded: Original file is
   * never offered on such an event.
   */
  eventCapped: boolean;
  /** Re-reads the cap from the server; resolves with the fresh value. */
  refreshPhotoCap: () => Promise<PhotoCap | null>;
  /** Pay per event, nothing uploaded yet: this upload starts the event's
   *  validity, and the dialog says so before the run begins. */
  startsValidity?: boolean;
  /**
   * The "Allow watermark" choice of this event's unfinished upload, kept in
   * IndexedDB so it survives a reload; null when none is in progress. Seeds the
   * toggle so continuing an interrupted upload does not start from "on" again.
   */
  sessionWatermark?: boolean | null;
  /** The event's type, so the example subfolder names read like this kind of event. */
  eventType?: string | null;
  /** Files already chosen outside the dialog (dropped on the empty event's drop zone): added once, as if picked here. */
  initialFiles?: File[];
  /**
   * An upload is running (and maybe others are queued). The batch picked here
   * joins the queue, and the event's limits are checked against what will be
   * left once the uploads ahead of it have landed. Null when nothing is running.
   */
  queueAhead?: UploadQueueAhead | null;
  /** For analytics only: whether the event had photos when the dialog opened. */
  eventState: "empty" | "has_photos";
};

type Analysis = {
  kind: "direct" | "grouped" | "mixed";
  /** Parent folder name when exactly one folder is selected; "" otherwise. */
  folderName: string;
  /** Resolved, named groups (flat folders by their own name + subfolders by name). */
  subGroups: Array<{ name: string; files: File[] }>;
  /** Images that genuinely have no home: loose-at-root of a subfoldered folder, or
   *  stray individual files mixed in with folder selections (§5c). */
  looseFiles: File[];
};

export function UploadModal({
  open,
  onClose,
  onStart,
  initialStep = "select",
  initialTarget = null,
  initialFolderOnly = false,
  folders,
  onCreateFolder,
  preferences,
  onSavePreferences,
  bookingArchiveTiers,
  bookingUploadTier,
  bookingId,
  photoCap,
  eventCapped,
  refreshPhotoCap,
  startsValidity = false,
  sessionWatermark = null,
  eventType = null,
  initialFiles,
  queueAhead = null,
  eventState,
}: Props) {
  // One dialog, several views. The destination picker used to be a separate
  // modal that unmounted to make way for this one — that double backdrop
  // animation is why it felt like two different decisions. It's now a step.
  const [step, setStep] = useState<UploadModalStep>(initialStep);
  const [target, setTarget] = useState<UploadFolderOption | null>(initialTarget);
  const [folderOnly, setFolderOnly] = useState(initialFolderOnly);
  const [files, setFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [directName, setDirectName] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [mixedOpen, setMixedOpen] = useState(false);
  /**
   * Files dropped from the selection because we can't publish them — RAW
   * originals and macOS sidecar/dotfiles. Silently discarding them made photos
   * "go missing"; the count is surfaced in the content panel instead.
   */
  const [skipped, setSkipped] = useState(0);
  // Root folder name (parts[0]) of the FIRST folder picked this session. The
  // first folder is parsed with first-level subfolder grouping; any folders
  // added afterwards are flattened under their own name (see analyze()).
  const [firstRoot, setFirstRoot] = useState<string | null>(null);
  /**
   * The `mixed` decision, made on step 1 and held across the step change. The
   * "where do uncategorised photos go?" question has to be answered before
   * advancing — asking it when the studio presses Upload on the Preferences
   * step would raise an unrelated folder question at the commit moment.
   * Cleared whenever the selection changes, since a resolution against a
   * changed selection is stale.
   */
  const [resolvedGroups, setResolvedGroups] = useState<Array<{ name: string; files: File[] }> | null>(null);
  /** Step 2's working copy of the event's preferences (persisted at Upload). */
  const [draftPrefs, setDraftPrefs] = useState<DeliveryPreferences>(preferences);
  /** True once the studio has changed the archive download row themselves in this dialog. */
  const [archiveAccessTouched, setArchiveAccessTouched] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefError, setPrefError] = useState<string | null>(null);
  /**
   * Step 2's "Allow watermark" switch: whether this run stamps the studio's
   * default watermark.
   *
   * ON for every new upload unless the studio switches it off in THIS dialog.
   * It used to start from the choice of the event's unfinished upload
   * (`sessionWatermark`), so one run with the mark switched off — then
   * interrupted — silently made every later upload on that event go up
   * without a mark too. The Wedding Booth lost 348 photos' watermark that way
   * (24 Nov 2026), and a missing mark cannot be added afterwards. Leaving the
   * mark off must be a fresh, visible decision each time, so the old choice is
   * only SHOWN (the hint below), never applied. Cleared on open.
   */
  const [watermarkOverride, setWatermarkOverride] = useState<boolean | null>(null);
  const allowWatermark = watermarkOverride ?? true;
  // Which preset this run stamps. Every preset with an image is offered; null
  // means the default one. Fetched when the dialog opens, so a preset added or
  // made default a moment ago in Settings shows up.
  const [watermarkPresets, setWatermarkPresets] = useState<WatermarkPreset[]>([]);
  const [presetChoice, setPresetChoice] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getWatermarkPresets()
      .then(({ presets }) => {
        if (!cancelled) setWatermarkPresets(presets.filter((p) => !!p.image_url));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Whether the browser has <input webkitdirectory> (the one-shot folder flow) at all.
  // Phone browsers have it too, so this alone can't tell a phone from a laptop: see onPhone.
  const [dirSupported] = useState(
    () => typeof document === "undefined" || "webkitdirectory" in document.createElement("input"),
  );

  // Phones and tablets: photos first, in a phone's words (see lib/upload-device).
  const [onPhone] = useState(onTouchUploadDevice);

  const single = !!target;

  // Storage-plan gating: on Monthly/Yearly plans, estimate the compressed upload
  // size and block if it would exceed the remaining GB. Inert (and absent) for
  // count-based plans and while usage is still loading.
  const { dlpUsage, dlpLoading } = useChrome();
  const storageGated = isStorageBasedPlan(dlpUsage?.service_type);
  // What is left once the uploads already running or queued have landed.
  const aheadGB = queueAhead?.gb ?? 0;
  const remainingGB = dlpUsage?.remaining != null ? Math.max(0, dlpUsage.remaining - aheadGB) : null;
  // null = not yet estimated; number = estimated GB. Re-derived on selection change.
  const [estimateGB, setEstimateGB] = useState<number | null>(null);
  const [estimating, setEstimating] = useState(false);
  /**
   * The run's quality tier. Defaults to HD — the tier every run used before
   * this existed, and the only one that costs a studio nothing extra.
   *
   * Mirrors the backend's gate (which is what actually enforces it, on every
   * presign and every multipart call): 4K on every plan, and Original only on
   * a storage plan of any size, and never on a pay per event event.
   */
  /**
   * The tier the studio has chosen for this run.
   *
   * Seeded from the event's last run rather than reset to HD each time: the
   * quality is an EVENT-level decision (every photo in one gallery should be
   * the same quality), so a studio picks it on the first upload and every later
   * batch inherits it. Re-seeded on the open transition, since the stored value
   * can arrive after the first render.
   */
  const [selectedVariant, setSelectedVariant] = useState<UploadVariant>("2560");
  /** A change away from the event's established tier, awaiting confirmation. */
  const [pendingTierChange, setPendingTierChange] = useState<UploadVariant | null>(null);
  /** True once the studio has picked a tier themselves in this dialog session.
   *  Until then the selection tracks the event's stored tier. */
  const [tierTouched, setTierTouched] = useState(false);
  /** The stored tier the selection was last seeded from, so a value arriving
   *  after the dialog opened still lands. */
  const [seededFrom, setSeededFrom] = useState<UploadVariant | null | undefined>(undefined);

  /**
   * Keep the selection on the event's established tier until the studio moves
   * it. Done during render rather than in an effect (the pattern MediaGrid uses
   * for its view reset) so the stale value is never painted.
   *
   * A one-shot seed on the open transition is NOT enough: `bookingUploadTier`
   * arrives with the media page, which can resolve after the dialog is already
   * open — the selector would then sit on HD forever, which is exactly the bug
   * this replaces.
   */
  if (open && !tierTouched && seededFrom !== bookingUploadTier) {
    setSeededFrom(bookingUploadTier);
    setSelectedVariant(bookingUploadTier ?? "2560");
  }
  const archiveAllowed = !dlpLoading;
  /** Why Original is not offered, or null when it is. The event first: a pay
   *  per event event refuses it whatever the studio's plan. */
  const originalBlockedBy: "capped" | "plan" | null = eventCapped ? "capped" : !storageGated ? "plan" : null;
  const originalAllowed = archiveAllowed && originalBlockedBy === null;
  const allowedFor = (v: UploadVariant) =>
    v === "original" ? originalAllowed : v === "4096" ? archiveAllowed : true;
  /**
   * What the run will actually use. Derived rather than corrected in an effect:
   * plan usage can land after the dialog opened, and a tier chosen before it
   * did would otherwise stay on screen and be sent to a backend that answers
   * 402. Deriving means there is never a moment where the selection and what
   * would be uploaded disagree.
   *
   * The fallback is HD, never the next tier down: quietly promoting a refused
   * Original run to 4K would still write an archive object, spending the
   * studio's storage on a decision they did not make.
   */
  const variant: UploadVariant = allowedFor(selectedVariant) ? selectedVariant : "2560";

  /**
   * Apply a tier change, asking first when it would depart from the tier this
   * event has already been uploaded at.
   *
   * Only a departure from an ESTABLISHED tier is worth a dialog: the first
   * upload has nothing to contradict, and returning to the established tier is
   * undoing a change rather than making one.
   */
  function requestTierChange(next: UploadVariant) {
    if (!bookingUploadTier || next === bookingUploadTier) {
      setTierTouched(true);
      setSelectedVariant(next);
      return;
    }
    setPendingTierChange(next);
  }

  /**
   * Which archive tiers the Downloads panel should describe.
   *
   * The UNION of what the event already holds and what this run is about to
   * add, because both are governed by the same preference. The run's own tier
   * has to be in there because the panel sits directly under the quality
   * selector and the studio expects the two to agree the moment they change it,
   * even though those copies don't exist yet; the event's existing tiers matter
   * for the other direction, since a studio adding a HD batch to an event that
   * already has originals still needs to see (and change) who may download
   * them. Empty on both counts means no unwatermarked copy exists or is coming,
   * and the row is not shown at all.
   */
  // The company-wide review switch locks this event's review preference row.
  const company = useCompany();
  const panelArchiveTiers: ArchiveTier[] = useMemo(() => {
    const tiers = new Set<ArchiveTier>(bookingArchiveTiers ?? []);
    if (variant !== "2560") tiers.add(variant);
    return [...tiers];
  }, [bookingArchiveTiers, variant]);

  /**
   * The draft as it will be saved and shown: with the tier aware download
   * default filled in for a first archive run (see withArchiveDefault). Derived,
   * never stored, so it follows the quality selector until the studio touches
   * the row, and never overwrites a saved choice.
   */
  const effectivePrefs = useMemo(
    () =>
      withArchiveDefault(draftPrefs, {
        saved: preferences,
        heldTiers: bookingArchiveTiers ?? [],
        runTiers: panelArchiveTiers,
        touched: archiveAccessTouched,
      }),
    [draftPrefs, preferences, bookingArchiveTiers, panelArchiveTiers, archiveAccessTouched],
  );

  // Reset whenever the modal opens.
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- resets all modal state on open transition, not a render loop
    setStep(initialStep);
    // Re-seed from scratch: a tier the studio picked and then cancelled out of
    // must not survive into the next time the dialog opens.
    setTierTouched(false);
    setSeededFrom(undefined);
    setPendingTierChange(null);
    setTarget(initialTarget);
    setFolderOnly(initialFolderOnly);
    setFiles([]);
    setSkipped(0);
    setDragOver(false);
    setDirectName(null);
    setNaming(false);
    setMixedOpen(false);
    setFirstRoot(null);
    setResolvedGroups(null);
    // Seeded on OPEN, not on entering step 2: the studio can toggle, press
    // Back, and come forward again — their in-progress choice must survive that.
    setDraftPrefs(preferences);
    setArchiveAccessTouched(false);
    setSavingPrefs(false);
    setPrefError(null);
    setWatermarkOverride(null);
    setEstimateGB(null);
    setEstimating(false);
    setSelectedVariant("2560");
    // The page's scroll lock comes from useDialogLayer below, shared with any
    // dialog opened on top (the photo-limit terms), so closing that one no
    // longer unlocks the page under this one.
    // Re-running on every `initialTarget` identity change would wipe a live
    // selection; the open transition is the only moment these should apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Fingerprint the selection by name+size so the estimate re-runs when photos
  // are added/removed but NOT on unrelated re-renders (analysis identity churns).
  const filesFingerprint = useMemo(
    () => `${files.length}:${files.map((f) => `${f.name}-${f.size}`).join("|")}`,
    [files],
  );

  // Debounced, off-render sampling estimate — only for storage plans with a
  // selection, and only once the studio has reached step 2. Ignores stale
  // results if the selection changes mid-sample.
  //
  // Deliberately NOT run on step 1: sampling really compresses a dozen photos
  // through the full pipeline, and step 1 is exactly where the selection keeps
  // changing — every add/remove would throw away an in-flight sample and start
  // another. By step 2 the selection is settled, so the work runs once.
  //
  // Leaving step 2 clears the estimate rather than caching it: coming forward
  // again re-samples (a second or two) and that is the only way a number on
  // screen is guaranteed to describe the selection actually in hand. Keeping a
  // cached value would show a stale figure for a selection edited on step 1.
  useEffect(() => {
    if (!open || !storageGated || files.length === 0 || step !== "preferences") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears stale estimate synchronously when the selection becomes empty/ungated or the studio steps back
      setEstimateGB(null);
      setEstimating(false);
      return;
    }
    let cancelled = false;
    setEstimating(true);
    const t = setTimeout(() => {
      estimateCompressedGB(files, variant)
        .then((gb) => {
          if (!cancelled) setEstimateGB(gb);
        })
        .catch(() => {
          if (!cancelled) setEstimateGB(null);
        })
        .finally(() => {
          if (!cancelled) setEstimating(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // filesFingerprint captures the selection; files is read inside. `variant`
    // is a real dependency: each tier stores a different set of objects, and on
    // an originals run the archive term is ~30x the delivery copy — an estimate
    // carried over from another tier would gate on a number that describes a
    // run the studio isn't about to start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, storageGated, step, filesFingerprint, variant]);

  /* ── Photo cap (pay-per-event events) ─────────────────────────────────────
   *
   * Checked on step 2, once the selection is final, the same place the storage
   * estimate is. The selection is split three ways:
   *  - already in the event: skipped by the engine at the start of a run
   *    (resolveDedup against the saved media ids), so never counted here;
   *  - deleted from this event before: uploading one again uses the event's
   *    allowance again, so the studio chooses (uploaded again by default);
   *  - new.
   * Counting the raw selection would ask a studio re-selecting a folder to pay
   * for photos it has already uploaded, or quietly spend the allowance on
   * photos it meant to be gone.
   *
   * What it costs is in upload units: a 4K photo uses `weight_4k`. That is
   * derived from the check and the tier at render, so changing the tier
   * re-prices the selection without asking the server again.
   *
   * This is a courtesy, not the control: the server refuses at presign and at
   * create-media whatever this dialog decides. If the lookup fails the whole
   * selection is counted as new, which can only over-ask, never under-ask. */
  const capped = photoCap !== null;
  const [capCheck, setCapCheck] = useState<{ cap: PhotoCap; newCount: number; deletedFiles: File[] } | null>(null);
  /** Upload previously deleted files again. On by default: a deleted photo can
   *  always be uploaded again; the studio may choose to skip them instead. */
  const [reuploadDeleted, setReuploadDeleted] = useState(true);
  /** The terms dialog is up: this dialog's own Escape handling stands down. */
  const [termsOpen, setTermsOpen] = useState(false);
  // Read through refs: neither is a reason to re-run the check.
  const photoCapRef = useRef(photoCap);
  const refreshPhotoCapRef = useRef(refreshPhotoCap);
  useEffect(() => {
    photoCapRef.current = photoCap;
    refreshPhotoCapRef.current = refreshPhotoCap;
  });

  useEffect(() => {
    if (!open || !capped || files.length === 0 || step !== "preferences") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears a stale result synchronously when the selection changes or the studio steps back
      setCapCheck(null);
      return;
    }
    let cancelled = false;
    Promise.all([refreshPhotoCapRef.current(), getUploadedAndDeletedMediaIds(bookingId).catch(() => null)]).then(
      ([fresh, ids]) => {
        if (cancelled) return;
        const cap = fresh ?? photoCapRef.current;
        if (!cap) return;
        let newCount = files.length;
        let deletedFiles: File[] = [];
        if (ids) {
          const inEvent = resolveDedup(bookingId, files, new Set(ids.mediaIds));
          const notInEvent = files.filter((_, i) => inEvent[i].match === null);
          const wasDeleted = resolveDedup(bookingId, notInEvent, new Set(ids.deletedMediaIds));
          deletedFiles = notInEvent.filter((_, i) => wasDeleted[i].match !== null);
          newCount = notInEvent.length - deletedFiles.length;
        }
        setReuploadDeleted(true);
        setCapCheck({ cap, newCount, deletedFiles });
      },
    );
    return () => {
      cancelled = true;
    };
    // filesFingerprint captures the selection; files is read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, capped, step, filesFingerprint, bookingId]);

  /* ── Already in this event (every plan) ────────────────────────────────
   * The engine skips a file whose photo is already in this event, in ANY
   * folder, and says nothing: a selection that is all duplicates ends in a
   * second with an empty folder, which looks like a broken upload (prod,
   * 2026-11-24). Counted here, the same way the engine decides, so the studio
   * sees it before pressing Upload. Best effort: no count on a failed lookup. */
  const [inEventCount, setInEventCount] = useState<number | null>(null);
  useEffect(() => {
    if (!open || files.length === 0 || step !== "preferences") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears a stale count synchronously when the selection changes or the studio steps back
      setInEventCount(null);
      return;
    }
    let cancelled = false;
    getUploadedMediaIds(bookingId)
      .then((ids) => {
        if (cancelled) return;
        const decisions = resolveDedup(bookingId, files, new Set(ids));
        setInEventCount(decisions.filter((d) => d.match !== null).length);
      })
      .catch(() => {
        if (!cancelled) setInEventCount(null);
      });
    return () => {
      cancelled = true;
    };
    // filesFingerprint captures the selection; files is read inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, filesFingerprint, bookingId]);
  const allInEvent = inEventCount !== null && inEventCount > 0 && inEventCount === files.length;

  const capWeight4k = photoCapWeight4k(capCheck?.cap ?? photoCap);
  /** Previously deleted files this run leaves out: none, unless the studio chose to skip them. */
  const skippedFiles = capCheck && !reuploadDeleted ? capCheck.deletedFiles : [];
  /** Upload units this run will use: the new files, plus the deleted ones if
   *  the studio chose to upload them again, at the selected tier. */
  const capIncoming = capCheck
    ? uploadUnitsForSelection(capCheck.newCount + (capCheck.deletedFiles.length - skippedFiles.length), variant, capWeight4k)
    : 0;
  /** What the Upload button sends: the selection minus the skipped files. */
  const uploadCount = files.length - skippedFiles.length;
  /** Units the uploads running or queued ahead of this one will still use:
   *  the limit has to fit them too, or this batch pauses on it halfway. */
  const capAhead = queueAhead?.units ?? 0;
  const capIncomingWithAhead = capIncoming + capAhead;
  const capOverBy = capCheck ? photoCapOverBy(capCheck.cap, capIncomingWithAhead) : 0;
  const overCap = capOverBy > 0;
  // True while a capped event's fit is still unknown. Upload stays disabled
  // until it clears, exactly like `estimatePending` for a storage plan.
  const capPending = capped && step === "preferences" && files.length > 0 && capCheck === null;

  // Only block once we have real numbers (never a false-positive before they land).
  const overStorage =
    storageGated &&
    !dlpLoading &&
    estimateGB !== null &&
    remainingGB !== null &&
    estimateGB > remainingGB;

  // True while a storage-gated selection's fit is still unknown — usage or the
  // size estimate hasn't landed yet. Start upload stays disabled until this
  // clears. Scoped to step 2, where the estimate actually runs: on step 1 it
  // would be permanently true (estimateGB is null there by design) and would
  // wedge the Next button forever.
  const estimatePending =
    storageGated &&
    step === "preferences" &&
    files.length > 0 &&
    (dlpLoading || estimating || estimateGB === null);

  // Escape unwinds one layer at a time: quality confirm → mixed popup → naming popup → close.
  // Stepping back — to the destination picker OR from Preferences to Select —
  // is an explicit footer action, so Escape stays predictable and always means
  // "close this dialog". From the Preferences step it closes the whole dialog
  // and persists nothing, exactly like Cancel.
  //
  // Runs through the shared dialog engine: only the top dialog hears Escape,
  // so the terms dialog opened over this one closes itself first; Tab stays
  // inside; focus returns to the Upload button on close.
  const panelRef = useRef<HTMLDivElement>(null);
  /** Closed without uploading (Cancel, X, Escape, the backdrop). A started upload closes through onClose itself. */
  function dismiss() {
    trackEvent("upload_dialog_closed", { step, scope: files.length > 0 ? "photos_chosen" : "no_photos", event_state: eventState });
    onClose();
  }
  useDialogLayer({
    open,
    panelRef,
    initialFocus: "keep-or-panel",
    onEscape: () => {
      if (termsOpen) return;
      if (pendingTierChange) {
        setPendingTierChange(null);
        return;
      }
      if (mixedOpen) {
        setMixedOpen(false);
        return;
      }
      if (naming) {
        setNaming(false);
        setFiles([]);
        setDirectName(null);
        return;
      }
      dismiss();
    },
  });

  // Files handed in from outside (see `initialFiles`): taken once per opening.
  const takenInitial = useRef<File[] | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      takenInitial.current = undefined;
      return;
    }
    if (!initialFiles || initialFiles.length === 0 || takenInitial.current === initialFiles) return;
    takenInitial.current = initialFiles;
    addFiles(initialFiles, "drop");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening; addFiles reads the state of that moment
  }, [open, initialFiles]);

  const analysis = useMemo<Analysis>(() => analyze(files, firstRoot), [files, firstRoot]);

  if (!open) return null;

  /** Back to the destination step — clears the in-progress selection, since it
   *  was gathered for a destination the user is now changing. */
  function goToPicker() {
    setStep("picker");
    setTarget(null);
    setFolderOnly(false);
    setFiles([]);
    setSkipped(0);
    setDirectName(null);
    setNaming(false);
    setFirstRoot(null);
    setResolvedGroups(null);
  }

  /** Chose an existing (or just-created) folder → straight into single-folder mode. */
  function pickTarget(folder: UploadFolderOption) {
    setTarget(folder);
    setFolderOnly(false);
    setFiles([]);
    setSkipped(0);
    setFirstRoot(null);
    setStep("select");
  }

  /** "Import folder with subfolders" → the multi-destination flow. */
  function pickImportWithSubfolders() {
    setTarget(null);
    setFolderOnly(true);
    setFiles([]);
    setSkipped(0);
    setFirstRoot(null);
    setStep("select");
  }

  function addFiles(picked: File[], method: "photos" | "folder" | "drop") {
    const { kept: filtered, skipped: dropped } = filterImages(picked);
    if (dropped > 0) {
      setSkipped((n) => n + dropped);
      trackEvent("upload_files_skipped", {
        method,
        scope: filtered.length === 0 ? "all" : "some",
        photo_count_bucket: photoCountBucket(dropped),
        event_state: eventState,
      });
    }
    if (filtered.length === 0) return;
    trackEvent("upload_photos_chosen", { method, photo_count_bucket: photoCountBucket(filtered.length), event_state: eventState });
    const merged = [...files, ...filtered];
    setFiles(merged);
    // A `mixed` resolution answered "where do THESE loose photos go?" — once the
    // selection changes it no longer describes what is about to be uploaded.
    setResolvedGroups(null);
    // Remember the first folder selection's root so analyze() applies first-level
    // subfolder grouping to it and flattens any folders added later.
    if (!single && firstRoot === null) {
      const root = filtered.map(relParts).find((p) => p.length >= 2)?.[0];
      if (root) setFirstRoot(root);
    }
    // Folder mode: a direct (loose-files) selection needs a folder name before
    // we can build a group — pop the "name this folder" sheet (§5d).
    if (!single && directName === null && merged.every((f) => relParts(f).length <= 1)) {
      setNaming(true);
    }
  }

  /** Opens the device's own chooser. */
  function openChooser(method: "photos" | "folder") {
    trackEvent("upload_chooser_opened", { method, event_state: eventState });
    (method === "photos" ? fileInputRef : folderInputRef).current?.click();
  }

  function handleFolderPick(e: React.ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(e.target.files ?? []), "folder");
    e.target.value = "";
  }

  function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    addFiles(Array.from(e.target.files ?? []), "photos");
    e.target.value = "";
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const items = e.dataTransfer.items;
    if (
      items &&
      items.length > 0 &&
      (items[0] as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry
    ) {
      walkDirectoryItems(items)
        .then((all) => addFiles(all, "drop"))
        .catch((err) => console.warn("[upload-modal] drop walk failed", err));
      return;
    }
    addFiles(Array.from(e.dataTransfer.files), "drop");
  }

  const hasSelection = files.length > 0;

  const headingName = single
    ? target?.name ?? "Folder"
    : analysis.kind === "direct"
      ? directName ?? "New folder"
      : analysis.folderName || "Selected photos";

  // Groups to preview in the right panel (loose photos shown as a pending row).
  const previewGroups: Array<{ name: string; files: File[]; pending?: boolean }> = single
    ? [{ name: target?.name ?? "Folder", files }]
    : analysis.kind === "direct"
      ? [{ name: directName ?? "New folder", files: analysis.looseFiles }]
      : analysis.kind === "mixed"
        ? [
            ...analysis.subGroups,
            ...(analysis.looseFiles.length
              ? [{ name: "Uncategorised photos", files: analysis.looseFiles, pending: true }]
              : []),
          ]
        : analysis.subGroups;

  /** Step 2, once the photos and their folders are settled. */
  function showOptions() {
    trackEvent("upload_options_reached", { photo_count_bucket: photoCountBucket(files.length), event_state: eventState });
    setStep("preferences");
  }

  /**
   * Step 1's "Next". Every question about WHERE the photos go is settled here,
   * before advancing — the Upload button on step 2 must be a plain commit, not
   * a place where an unrelated folder question can still surface.
   *
   * No storage check here any more: the size estimate is sampled on step 2, so
   * on step 1 there is nothing to check against. An over-quota selection is
   * caught on step 2 instead, where the Upload button is disabled and the
   * overrun notice explains why.
   */
  function goNext() {
    if (files.length === 0) return;
    if (!single && analysis.kind === "mixed") {
      // Hold until the user decides where loose photos go (§5c); resolveMixed
      // stores the answer and advances.
      setMixedOpen(true);
      return;
    }
    showOptions();
  }

  /**
   * Step 2's "Upload". Persists any changed preferences FIRST and only then
   * hands the plan over — a batch must never go live under preferences the
   * studio believed they had already changed.
   */
  async function startUpload(opts: { capCleared?: boolean } = {}) {
    // Re-check defensively: usage could have landed between the two steps.
    if (uploadCount <= 0 || estimatePending || overStorage || savingPrefs) return;
    // `capCleared` is passed by the photo-limit panel the moment a capacity
    // purchase is confirmed: the state this render closed over still says
    // "over", but the cap has grown and the selection now fits.
    if (capPending || (overCap && !opts.capCleared)) return;

    if (changedPreferenceKeys(effectivePrefs, preferences).length > 0) {
      setSavingPrefs(true);
      setPrefError(null);
      try {
        await onSavePreferences(effectivePrefs);
      } catch (err) {
        setPrefError(err instanceof Error ? err.message : "Couldn’t save preferences");
        setSavingPrefs(false);
        return; // stay on step 2 — nothing uploads
      }
      setSavingPrefs(false);
    }

    // What later batches are checked against while this one waits or runs.
    const facts = { capUnits: capCheck ? capIncoming : null, estimateGB: storageGated ? estimateGB : null };

    // Tier and a count bucket only: never a file or folder name.
    trackEvent("upload_started", { tier: uploadTierWord(variant), photo_count_bucket: photoCountBucket(uploadCount), event_state: eventState });

    // Previously deleted files the studio chose to skip leave the run here, so
    // they are neither uploaded nor counted. Groups left empty are dropped.
    const skip = new Set(skippedFiles);
    const keep = (list: File[]) => (skip.size === 0 ? list : list.filter((file) => !skip.has(file)));
    const keepGroups = (groups: Array<{ name: string; files: File[] }>) =>
      skip.size === 0
        ? groups
        : groups.map((group) => ({ ...group, files: keep(group.files) })).filter((group) => group.files.length > 0);

    if (single && target) {
      onStart({
        mode: "single",
        files: keep(files),
        targetFolderId: target.id,
        targetFolderName: target.name,
        variant,
        watermark: allowWatermark, watermarkPresetId: presetChoice,
        ...facts,
      });
      onClose();
      return;
    }
    if (resolvedGroups) {
      // The `mixed` case, already answered on step 1.
      onStart({ mode: "grouped", groups: keepGroups(resolvedGroups), variant, watermark: allowWatermark, watermarkPresetId: presetChoice, ...facts });
      onClose();
      return;
    }
    if (analysis.kind === "direct") {
      onStart({
        mode: "grouped",
        groups: keepGroups([{ name: directName ?? defaultFolderName(), files: analysis.looseFiles }]),
        variant,
        watermark: allowWatermark, watermarkPresetId: presetChoice,
        ...facts,
      });
      onClose();
      return;
    }
    // grouped → every photo already belongs to a named folder.
    onStart({ mode: "grouped", groups: keepGroups(analysis.subGroups), variant, watermark: allowWatermark, watermarkPresetId: presetChoice, ...facts });
    onClose();
  }

  /** Records the §5c decision and advances — it no longer starts the upload,
   *  since the studio still has the Preferences step to pass through. */
  function resolveMixed(decision: { target: string } | "skip") {
    setMixedOpen(false);
    const groups = analysis.subGroups.map((g) => ({ name: g.name, files: [...g.files] }));
    if (decision !== "skip") {
      const existing = groups.find((g) => g.name === decision.target);
      if (existing) existing.files.push(...analysis.looseFiles);
      else groups.push({ name: decision.target, files: [...analysis.looseFiles] });
    }
    setResolvedGroups(groups);
    showOptions();
  }

  return (
    <div
      /* The vertical offset lives in THIS element's padding and the panel below
         is capped at `max-h-full`, so the panel can never be taller than the
         viewport minus that offset. The old pairing — `pt-24` here plus
         `max-h-[90vh]` on the panel — overflowed on every screen shorter than
         960px (96px + 90% of h > h whenever h < 960), and what fell off the
         bottom was the footer holding Cancel/Next/Upload. The drop-down offset
         is now gated on available HEIGHT rather than width, so it still sits
         below the topbar on a roomy screen and hugs the top on a short one,
         where every pixel belongs to the content instead. Correctness no longer
         depends on picking the right thresholds — `max-h-full` derives from
         this box, so whatever the offset, the panel fits. */
      className="fixed inset-0 z-(--layer-dialog) flex items-start justify-center overflow-hidden px-4 py-6 [@media(min-height:760px)]:pt-16 [@media(min-height:900px)]:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Upload media"
    >
      <button
        type="button"
        aria-label="Close modal"
        onClick={dismiss}
        className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/40 backdrop-blur-[1px]"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`dash-rise relative flex max-h-full w-full flex-col overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-white shadow-menu outline-none ${
          step === "picker"
            ? "max-w-[480px]"
            : step === "preferences"
              ? // One column of decisions, no rail. Wider than the old 620px
                // (which was sized around a rail that took a third of it) so a
                // tier's label and its one-line explanation sit on one line
                // each, but short of step 1's 760px — this step is a list of
                // choices, not a file browser.
                "max-w-[680px]"
              : "max-w-[760px]"
        }`}
        style={{ transition: "max-width 220ms ease" }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--color-brand-border)] px-6 py-4">
          <div>
            {/* The destination picker is an unnumbered pre-step, so the counter
                appears only once the studio is actually inside the two steps. */}
            {step !== "picker" && (dirSupported || MOBILE_UPLOAD_ENABLED) && (
              <StepIndicator current={step === "preferences" ? 2 : 1} />
            )}
            <h2 className="text-[18px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">
              {step === "picker"
                ? "Where should these photos go?"
                : step === "preferences"
                  ? "Upload preferences"
                  : "Upload media"}
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--color-brand-muted)]">
              {step === "picker"
                ? "Pick a folder, start a new one, or bring across a folder that already has subfolders."
                : !dirSupported && !MOBILE_UPLOAD_ENABLED
                  ? "Uploading needs a desktop browser."
                  : step === "preferences"
                    ? ""
                    : single
                      ? "Pick photos to add to this folder."
                      : onPhone && folderOnly
                        ? "Choose a folder on this device. Its subfolders become folders here."
                        : onPhone || !dirSupported
                        ? "Pick photos from this device. You'll name the folder they go into next."
                        : "Drop the folder from your computer — we'll rebuild its subfolders here."}
            </p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="brand-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
            aria-label="Close"
          >
            <IconX />
          </button>
        </div>

        {step === "picker" ? (
          <DestinationPicker
            folders={folders}
            onPick={pickTarget}
            onCreateFolder={onCreateFolder}
            onImportWithSubfolders={pickImportWithSubfolders}
            dirSupported={dirSupported}
            onPhone={onPhone}
            eventType={eventType}
          />
        ) : !dirSupported && !MOBILE_UPLOAD_ENABLED ? (
          <DesktopOnlyNotice onClose={dismiss} />
        ) : (
          <>
          {step === "preferences" ? (
            /* Step 2 is a single column of decisions, in the order they matter.
               It used to carry step 1's two-column shape with a "What guests
               will see" rail, but that rail only ever restated one toggle
               sitting three inches to its right, and it cost the controls a
               third of the dialog's width — width the quality tiers actually
               need to be readable.
   
               Order is deliberate: quality first, because it decides what the
               run stores, how long it takes and whether it fits the plan (the
               estimate below reacts to it live). Downloads second, because it
               only decides what guests may do once the photos have landed. */
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-6 sm:px-7">
              {/* The first upload of a pay per event event starts its validity,
                  for good. Said here, before the run starts, so a test photo
                  during setup is never a surprise. */}
              {startsValidity && (
                <p
                  role="note"
                  className="rounded-field border border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]"
                >
                  <span className="font-semibold">{FIRST_UPLOAD_VALIDITY.uploadLead}</span> {FIRST_UPLOAD_VALIDITY.uploadBody}
                </p>
              )}
              <StepSection
                title="Upload quality"
                description="How large the saved photos are."
              >
                <QualityTierSelector
                  value={variant}
                  onChange={requestTierChange}
                  archiveAllowed={archiveAllowed}
                  originalAllowed={originalAllowed}
                  originalBlockedBy={dlpLoading ? null : originalBlockedBy}
                  weightNote={
                    photoCap && variant === "4096"
                      ? `Each 4K photo uses ${capWeight4k.toLocaleString("en-IN")} of this event’s ${photoCap.cap.toLocaleString("en-IN")} uploads.`
                      : null
                  }
                />
              </StepSection>

              {/* Second, straight under quality: both decide what is written
                  for THIS run, and neither can be changed on the photos once
                  they have landed (the mark is baked in as they upload). */}
              <StepSection
                title="Watermark"
                description="Stamp your logo on the photos your guests see."
              >
                <div className="overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-white">
                  <ToggleRow
                    label="Allow watermark"
                    hint={`${WATERMARK_HINT[variant]} It is applied as the photos upload and cannot be added to them afterwards.${
                      sessionWatermark === false && watermarkOverride === null
                        ? " Note: your unfinished upload on this event went up without a watermark."
                        : ""
                    }`}
                    checked={allowWatermark}
                    onChange={setWatermarkOverride}
                    disabled={savingPrefs}
                  />
                  {allowWatermark && watermarkPresets.length > 1 && (
                    <label className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-brand-border)] px-4 py-3">
                      <span className="text-[13px] font-semibold text-[var(--color-brand-ink)]">Watermark to use</span>
                      <select
                        value={presetChoice ?? ""}
                        onChange={(e) => setPresetChoice(e.target.value || null)}
                        disabled={savingPrefs}
                        className="brand-focus h-9 min-w-[200px] rounded-field border border-[var(--color-brand-control)] bg-white px-2.5 text-[13px] text-[var(--color-brand-ink)]"
                      >
                        <option value="">
                          {`Default (${watermarkPresets.find((p) => p.is_default)?.name || "none set"})`}
                        </option>
                        {watermarkPresets.map((p) => (
                          <option key={p._id} value={p._id}>
                            {p.name || "Untitled"}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              </StepSection>

              <StepSection title="Check before uploading: orientation and watermark" description="The first photos of your selection, made the same way the upload makes them.">
                <UploadPreviewStrip
                  files={files.filter((file) => !skippedFiles.includes(file))}
                  variant={variant}
                  watermark={allowWatermark}
                  watermarkPresetId={presetChoice}
                />
              </StepSection>

              <StepSection
                title="Guest gallery"
                description="Choose what guests can do with these photos."
              >
                <DeliveryPreferencesPanel
                  value={effectivePrefs}
                  onChange={(next) => {
                    if (next.archive_download_access !== effectivePrefs.archive_download_access) setArchiveAccessTouched(true);
                    setDraftPrefs(next);
                  }}
                  disabled={savingPrefs}
                  context={{
                    archiveTiers: panelArchiveTiers,
                    googleReviewEnabledGlobally: company?.google_review_enabled !== false,
                  }}
                />
              </StepSection>
            </div>
          ) : (
          /* Body — same two-column shape in both modes: context on the left,
              the drop zone on the right. (Single-folder mode used to announce its
              destination in a tinted banner above a full-width drop zone, which
              read as a different screen for no reason.) */
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[240px_1fr] lg:grid-cols-[280px_1fr]">
            {/* Left: the destination, or the subfolder guide when importing.
                (Hidden on mobile — in production the guard replaces the whole body there.)
                Hidden below 768px too: at 640–767px a fixed 280px rail took
                ~43% of the panel and squeezed the drop zone it was explaining.
                Scrolls independently so a short viewport clips nothing. */}
            <div className="hidden flex-col overflow-y-auto border-r border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-6 py-6 md:flex">
              {single ? (
                <>
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
                    Uploading to
                  </div>
                  <div className="flex items-start gap-2.5 rounded-field border border-[var(--color-brand-border)] bg-white px-3 py-3">
                    <span className="mt-px inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-field bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
                      <IconFolder size={16} />
                    </span>
                    <span className="min-w-0 break-words text-[14px] font-semibold leading-snug text-[var(--color-brand-ink)]">
                      {target?.name ?? "Folder"}
                    </span>
                  </div>
                  <p className="mt-4 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]">
                    <strong>Straight in, no sorting.</strong> Every photo you pick lands in this folder,
                    exactly as it is.
                  </p>
                  <div className="mt-2.5 rounded-md bg-[var(--color-brand-terracotta-soft)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--color-brand-terracotta-deep)]">
                    Wrong folder? Change the destination from the bottom-left.
                  </div>
                </>
              ) : (
                <>
                  <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
                    How it works
                  </div>
                  <UploadIllustration eventType={eventType} />
                  <p className="mt-4 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]">
                    <strong>Your folders, exactly as you filed them.</strong> Drop a folder with
                    subfolders inside and each one arrives here as its own folder.
                  </p>
                  <div className="mt-2.5 rounded-md bg-[var(--color-brand-terracotta-soft)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--color-brand-terracotta-deep)]">
                    Names aren&apos;t final — rename any folder later from the sidebar.
                  </div>
                </>
              )}
            </div>

            {/* Right: drop zone OR content panel */}
            <div className="flex min-h-0 flex-col overflow-y-auto px-5 py-6 sm:px-7">
              {!hasSelection ? (
                <DropZone
                  dragOver={dragOver}
                  setDragOver={setDragOver}
                  onDrop={handleDrop}
                  onBrowseFolder={() => openChooser("folder")}
                  onBrowseFiles={() => openChooser("photos")}
                  single={single}
                  folderOnly={folderOnly}
                  dirSupported={dirSupported}
                  onPhone={onPhone}
                  skipped={skipped}
                />
              ) : (
                <ContentPanel
                  headingName={headingName}
                  totalImages={files.length}
                  groups={previewGroups}
                  skipped={skipped}
                  onAddMore={() => openChooser(single || !dirSupported || (onPhone && !folderOnly) ? "photos" : "folder")}
                />
              )}

              <input
                ref={folderInputRef}
                type="file"
                multiple
                accept="image/*"
                onChange={handleFolderPick}
                className="hidden"
                {...({ webkitdirectory: "true", directory: "true" } as Record<string, string>)}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                onChange={handleFilePick}
                className="hidden"
              />
            </div>
          </div>
          )}

          {/* A failed preferences save keeps the studio on step 2 with the
              draft intact — nothing uploads under settings that didn't stick. */}
          {step === "preferences" && prefError && (
            <div className="border-t border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-6 py-3">
              <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-warning)]">
                <IconWarningCircle size={16} className="mt-0.5 shrink-0" />
                <p>{prefError}</p>
              </div>
            </div>
          )}

          {/* An archive-tier run is measured in hours, not minutes, and the
              whole thing depends on this tab staying alive. Say so plainly
              BEFORE the run starts — afterwards there is nothing to be done
              about it, and the beforeunload prompt is far too late to be the
              first a studio hears of it. */}
          {step === "preferences" && variant !== "2560" && hasSelection && (
            <ArchiveRunNotice variant={variant} />
          )}

          {/* Only when moving OFF the tier this event already uses — see
              requestTierChange. */}
          {pendingTierChange && bookingUploadTier && (
            <TierChangeConfirm
              from={bookingUploadTier}
              to={pendingTierChange}
              onConfirm={() => {
                setTierTouched(true);
                setSelectedVariant(pendingTierChange);
                setPendingTierChange(null);
              }}
              onCancel={() => setPendingTierChange(null)}
            />
          )}

          {/* Storage estimate / overrun warning (Monthly / Yearly plans only).
              Step 2 only — that's where the estimate is sampled, and it's the
              step whose Upload button the number actually gates. */}
          {storageGated && step === "preferences" && hasSelection && !dlpLoading && (
            <StorageEstimateNotice
              estimating={estimating}
              estimateGB={estimateGB}
              remainingGB={remainingGB}
              over={overStorage}
              variant={variant}
              afterQueue={aheadGB > 0}
            />
          )}

          {/* Photo cap (pay-per-event events only). Fits: one quiet line. Does
              not fit: the Upload button below gives way to this panel, the way
              an over-quota storage estimate blocks it, and the upload starts by
              itself once a capacity purchase is confirmed. The selection and
              every choice on this step stay exactly as they are throughout. */}
          {step === "preferences" && hasSelection && inEventCount !== null && inEventCount > 0 && (
            <p
              role="status"
              className={
                allInEvent
                  ? "border-t border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-6 py-3 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]"
                  : "border-t border-[var(--color-brand-border)] px-6 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-muted)]"
              }
            >
              {allInEvent
                ? `All ${files.length.toLocaleString("en-IN")} of these photos are already in this event, so nothing will upload. Look for them in the event's other folders.`
                : `${inEventCount.toLocaleString("en-IN")} of these photos ${inEventCount === 1 ? "is" : "are"} already in this event and will be skipped.`}
            </p>
          )}
          {/* Files deleted from this event before: uploading them again uses
              the allowance again, so the studio decides. Uploaded again by default. */}
          {step === "preferences" && hasSelection && capCheck && capCheck.deletedFiles.length > 0 && (
            <div className="border-t border-[var(--color-brand-border)] px-6 py-3 text-[12.5px] leading-relaxed text-[var(--color-brand-ink)]">
              <p>
                {capCheck.deletedFiles.length.toLocaleString("en-IN")} of these photos{" "}
                {capCheck.deletedFiles.length === 1 ? "was" : "were"} deleted from this event before. Uploading{" "}
                {capCheck.deletedFiles.length === 1 ? "it" : "them"} again uses{" "}
                {uploadUnitsForSelection(capCheck.deletedFiles.length, variant, capWeight4k).toLocaleString("en-IN")} more
                uploads.
              </p>
              <div role="radiogroup" aria-label="Previously deleted photos" className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
                {[
                  { value: true, label: "Upload them again" },
                  { value: false, label: "Skip them" },
                ].map((option) => (
                  <label key={option.label} className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="reupload-deleted"
                      checked={reuploadDeleted === option.value}
                      onChange={() => setReuploadDeleted(option.value)}
                      disabled={savingPrefs}
                      className="h-3.5 w-3.5 accent-[var(--color-brand-terracotta)]"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </div>
          )}
          {step === "preferences" && hasSelection && capCheck && !overCap && (
            <p className="border-t border-[var(--color-brand-border)] px-6 py-2.5 text-right text-[13px] tabular-nums text-[var(--color-brand-body-strong)]">
              {(capCheck.cap.used + capIncomingWithAhead).toLocaleString("en-IN")} of{" "}
              {capCheck.cap.cap.toLocaleString("en-IN")} uploads used after this upload
              {capAhead > 0 && " and the ones ahead of it"}
            </p>
          )}
          {step === "preferences" && hasSelection && capCheck && overCap && (
            <div className="border-t border-[var(--color-brand-warning)]/30 bg-[var(--color-brand-warning-soft)] px-5 py-4 sm:px-6">
              <PhotoCapPanel
                bookingId={bookingId}
                photoCap={capCheck.cap}
                incoming={capIncomingWithAhead}
                incomingAhead={capAhead}
                context="selection"
                refreshPhotoCap={refreshPhotoCap}
                onTermsOpenChange={setTermsOpen}
                onCapacityAdded={(fresh) => {
                  setCapCheck({ ...capCheck, cap: fresh });
                  // Paid and confirmed. If it now fits, upload without making
                  // the studio press Upload again; if it still does not (the
                  // purchase was smaller than the overrun), the panel stays.
                  if (photoCapOverBy(fresh, capIncomingWithAhead) <= 0) void startUpload({ capCleared: true });
                }}
                secondary={{
                  label: "Go back and select fewer photos",
                  onClick: () => setStep("select"),
                }}
              />
            </div>
          )}

          {/* An upload is already running: say plainly what pressing Upload
              does now, so the studio can add this camera and walk away. */}
          {queueAhead && queueAhead.batches > 0 && (
            <p
              role="status"
              className="flex items-start gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-terracotta-soft)] px-4 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-terracotta-deep)] sm:px-6"
            >
              <IconClock size={14} className="mt-0.5 shrink-0" />
              <span>
                {queueAhead.batches === 1
                  ? "An upload is running. "
                  : `${queueAhead.batches.toLocaleString("en-IN")} uploads are ahead of this one. `}
                These photos join the queue and start by themselves when{" "}
                {queueAhead.batches === 1 ? "it finishes" : "those finish"} — you can close this and keep working.
              </span>
            </p>
          )}

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-4 py-3.5 sm:gap-2.5 sm:px-6">
            {step === "preferences" ? (
              /* Back takes the leading slot on step 2. "Change destination" is
                 deliberately NOT offered here — it clears the selection, and a
                 selection-wiping control next to a confirm button is a trap. */
              <button
                type="button"
                onClick={() => setStep("select")}
                disabled={savingPrefs}
                className="brand-focus mr-auto inline-flex h-10 items-center gap-1.5 rounded-field px-2 text-[14px] font-medium text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <IconChevronLeft size={15} />
                Back
              </button>
            ) : (
              /* Always available on this step — the destination picker is reachable
                  from any entry point (a folder tab, the banner's old "Change", or
                  after switching into the subfolder import). */
              <button
                type="button"
                onClick={goToPicker}
                className="brand-focus mr-auto inline-flex h-10 items-center gap-1.5 rounded-field px-2 text-[14px] font-medium text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)]"
              >
                <IconChevronLeft size={15} />
                Change<span className="hidden sm:inline"> destination</span>
              </button>
            )}
            <Button variant="secondary"
              type="button"
              onClick={dismiss}
              disabled={savingPrefs}
            >
              Cancel
            </Button>
            {step === "preferences" && overCap ? null : step === "preferences" ? (
              <Button
                type="button"
                disabled={uploadCount <= 0 || overStorage || estimatePending || capPending || savingPrefs}
                onClick={() => void startUpload()}
              >
                {savingPrefs
                  ? "Saving preferences…"
                  : capPending
                    ? "Checking upload limit…"
                    : `${queueAhead && queueAhead.batches > 0 ? "Add to queue" : "Upload"} · ${uploadCount.toLocaleString("en-IN")} photo${uploadCount === 1 ? "" : "s"}`}
              </Button>
            ) : (
              <Button
                type="button"
                /* Storage fit is decided on step 2, where the estimate runs —
                   see goNext. */
                disabled={files.length === 0}
                onClick={goNext}
              >
                Next
              </Button>
            )}
          </div>
          </>
        )}

        {/* §5d — name this folder (direct image selection) */}
        {naming && (
          <NameFolderPopup
            defaultValue={defaultFolderName()}
            onConfirm={(name) => {
              setDirectName(name.trim() || defaultFolderName());
              setNaming(false);
            }}
            onCancel={() => {
              setNaming(false);
              setFiles([]);
              setDirectName(null);
            }}
          />
        )}

        {/* §5c — where should uncategorised photos go? */}
        {mixedOpen && (
          <MixedFolderPopup
            subfolderNames={analysis.subGroups.map((g) => g.name)}
            looseCount={analysis.looseFiles.length}
            onPickExisting={(name) => resolveMixed({ target: name })}
            onCreate={(name) => resolveMixed({ target: name })}
            onSkip={() => resolveMixed("skip")}
            onClose={() => setMixedOpen(false)}
          />
        )}
      </div>
    </div>
  );
}

/* ── step indicator ────────────────────────────────────────────── */

/**
 * "Step 1 of 2 · Select Media". Quiet by design — it orients, it doesn't
 * navigate. The destination picker isn't counted here: it happens before the
 * studio has committed to uploading anything.
 */
function StepIndicator({ current }: { current: 1 | 2 }) {
  const label = current === 1 ? "Select Media" : "Preferences";
  return (
    <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
      <span className="flex items-center gap-1" aria-hidden>
        {[1, 2].map((n) => (
          <span
            key={n}
            className="h-1 w-4 rounded-full transition-colors"
            style={{
              background:
                n <= current ? "var(--color-brand-terracotta)" : "var(--color-brand-outline)",
            }}
          />
        ))}
      </span>
      <span>
        Step {current} of 2 · {label}
      </span>
    </div>
  );
}

/* ── step 2 rail — plain-language read-out of the draft ────────── */

/* ── drop zone ─────────────────────────────────────────────────── */

function DropZone({
  dragOver,
  setDragOver,
  onDrop,
  onBrowseFolder,
  onBrowseFiles,
  single,
  folderOnly,
  dirSupported,
  onPhone,
  skipped,
}: {
  dragOver: boolean;
  setDragOver: (v: boolean) => void;
  onDrop: (e: React.DragEvent) => void;
  onBrowseFolder: () => void;
  onBrowseFiles: () => void;
  single: boolean;
  folderOnly: boolean;
  /** False when the browser has no directory picker, so photos are the only route in. */
  dirSupported: boolean;
  /** Phones and tablets: nothing to drop, and the photo gallery comes first. */
  onPhone: boolean;
  /** Files dropped from the last pick because we can't publish them. */
  skipped: number;
}) {
  // Single-folder mode picks loose photos; the import flow picks a directory
  // where the browser can.
  const canBrowseFolder = !single && dirSupported;
  // In the import flow, individual photos are the secondary route — unless the
  // caller asked for folders only.
  const showFileButton = !canBrowseFolder || !folderOnly;
  const fileButtonPrimary = !canBrowseFolder || (onPhone && !folderOnly);
  const fileButtonLabel = onPhone ? "Choose photos" : canBrowseFolder ? "Or pick photos" : "Browse photos";
  const heading =
    onPhone || !dirSupported
      ? folderOnly && canBrowseFolder
        ? "Choose your folder"
        : "Choose your photos"
      : single
        ? "Drop your photos here"
        : "Drop your folder here";
  const folderButton = canBrowseFolder && (
    <Button
      type="button"
      variant={fileButtonPrimary ? "secondary" : "primary"}
      onClick={onBrowseFolder}
      className="px-5"
    >
      {fileButtonPrimary ? "Or pick a folder" : "Browse folders"}
    </Button>
  );

  return (
    <>
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragOver(false);
        }}
        onDrop={onDrop}
        className={`flex min-h-[220px] flex-1 flex-col items-center justify-center gap-3 rounded-card border-2 border-dashed px-6 py-9 transition-colors ${
          dragOver
            ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]"
            : "border-[var(--color-brand-outline)] bg-white"
        }`}
      >
        <div className="inline-flex h-14 w-14 items-center justify-center rounded-card bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
          <IconUpload size={26} />
        </div>
        <div className="text-center text-[15px] font-semibold text-[var(--color-brand-ink)]">
          {heading}
        </div>
        <div className="max-w-[280px] text-center text-[13px] leading-relaxed text-[var(--color-brand-muted)]">
          JPG · PNG · HEIC · WebP · no size limit
        </div>
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2">
          {!fileButtonPrimary && folderButton}
          {showFileButton && (
            <Button
              variant={fileButtonPrimary ? "primary" : "secondary"}
              onClick={onBrowseFiles}
              className="px-5 font-semibold"
            >
              {fileButtonLabel}
            </Button>
          )}
          {fileButtonPrimary && folderButton}
        </div>
        {/* A pick can end up empty — say why rather than looking broken. */}
        {skipped > 0 && (
          <p className="max-w-[300px] text-center text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
            {skipped.toLocaleString("en-IN")} file{skipped === 1 ? " was" : "s were"} skipped. A gallery
            shows JPG, PNG, HEIC and WebP photos. For RAW files, export them as JPG first, then choose
            the JPGs.
          </p>
        )}
      </div>
    </>
  );
}

/* ── desktop-only guard (§C) ───────────────────────────────────── */

/**
 * Uploading needs `<input webkitdirectory>` and a real filesystem drag-and-drop
 * — neither of which mobile browsers give us. The entry points are already
 * desktop-only, so this is the belt to that pair of braces: if the dialog is
 * ever opened on an unsupported device, it says so instead of offering a drop
 * zone and file input that would half-work. Where MOBILE_UPLOAD_ENABLED (on in
 * every build now) both are lifted, and the dialog falls back to the photo picker.
 */
function DesktopOnlyNotice({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-7 py-12 text-center">
      <div className="inline-flex h-14 w-14 items-center justify-center rounded-card bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
        <IconMonitor size={26} />
      </div>
      <h3 className="text-[16px] font-bold tracking-tight text-[var(--color-brand-ink)]">
        Uploading works on your laptop
      </h3>
      <p className="max-w-[340px] text-[13px] leading-relaxed text-[var(--color-brand-muted)]">
        Phone browsers can&apos;t hand over a folder with its subfolders intact, and event uploads are
        far too big for a mobile connection. Open this event on your computer and the whole shoot goes
        up in one drop.
      </p>
      <Button variant="secondary"
        type="button"
        onClick={onClose}
        className="mt-2"
      >
        Got it
      </Button>
    </div>
  );
}

/* ── destination picker (step 1) ───────────────────────────────── */

/**
 * Choose where photos land. Two genuinely different things live here, so
 * they're kept apart by a divider:
 *   - a destination folder (existing chip, or "+ New folder" — one folder,
 *     created empty and uploaded into immediately), and
 *   - importing a folder that already has subfolders, which fans out into
 *     several destination folders at once.
 */
function DestinationPicker({
  folders,
  onPick,
  onCreateFolder,
  onImportWithSubfolders,
  dirSupported,
  onPhone,
  eventType,
}: {
  folders: UploadFolderOption[];
  onPick: (folder: UploadFolderOption) => void;
  onCreateFolder: (name: string) => Promise<UploadFolderOption | null>;
  onImportWithSubfolders: () => void;
  dirSupported: boolean;
  /** Phones and tablets: a folder is chosen, not dropped. */
  onPhone: boolean;
  eventType: string | null;
}) {
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const hasFolders = folders.length > 0;

  // Same inline-input pattern as the folders sidebar: type, press Enter, and
  // you're already uploading into the new folder — no second dialog.
  async function commitNewFolder(name: string) {
    const trimmed = name.trim();
    setCreating(false);
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const created = await onCreateFolder(trimmed);
      if (created) onPick(created);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5">
      <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
        Upload to an existing folder
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            disabled={busy}
            onClick={() => onPick(f)}
            className="brand-focus inline-flex items-center gap-1.5 rounded-full border border-[var(--color-brand-border)] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[var(--color-brand-ink)] hover:border-[var(--color-brand-terracotta)] hover:bg-[var(--color-brand-terracotta-soft)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <IconFolder size={13} className="text-[var(--color-brand-muted)]" />
            {f.name}
          </button>
        ))}

        {creating ? (
          <span className="inline-flex h-[34px] w-[170px] items-center rounded-full border border-[var(--color-brand-terracotta)] bg-white px-2">
            <InlineFolderInput
              placeholder="New folder name"
              onCommit={commitNewFolder}
              onCancel={() => setCreating(false)}
            />
          </span>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setCreating(true)}
            className="brand-focus inline-flex items-center gap-1 rounded-full border border-dashed border-[var(--color-brand-border)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-brand-muted)] hover:border-[var(--color-brand-outline)] hover:text-[var(--color-brand-ink)] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="text-[14px] leading-none">+</span>
            New folder
          </button>
        )}
      </div>

      <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
        {hasFolders
          ? "Every photo lands in the one folder you pick — nothing gets re-sorted."
          : "No folders yet. Name one above and you'll go straight to picking photos."}
      </p>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-[var(--color-brand-border)]" />
        <span className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
          Or
        </span>
        <span className="h-px flex-1 bg-[var(--color-brand-border)]" />
      </div>

      <button
        type="button"
        disabled={busy || !dirSupported}
        onClick={onImportWithSubfolders}
        className="brand-focus flex w-full items-start gap-3 rounded-field border border-[var(--color-brand-border)] bg-white p-3.5 text-left hover:border-[var(--color-brand-terracotta)] hover:bg-[var(--color-brand-terracotta-soft)] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-field bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
          <IconFolderTree size={17} />
        </span>
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-[var(--color-brand-ink)]">
            Import a folder with subfolders
          </span>
          <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
            {dirSupported
              ? onPhone
                ? `Choose one folder. Each subfolder inside it (${exampleFoldersFor(eventType).join(", ")}…) becomes its own folder here.`
                : `Drop one folder. Each subfolder inside it (${exampleFoldersFor(eventType).join(", ")}…) becomes its own folder here.`
              : "Available on desktop."}
          </span>
        </span>
      </button>
    </div>
  );
}

/* ── post-selection content panel (§5a) ────────────────────────── */

function ContentPanel({
  headingName,
  totalImages,
  groups,
  skipped,
  onAddMore,
}: {
  headingName: string;
  totalImages: number;
  groups: Array<{ name: string; files: File[]; pending?: boolean }>;
  /** Files we filtered out of the pick (RAW originals, macOS sidecars/dotfiles). */
  skipped: number;
  onAddMore: () => void;
}) {
  return (
    <div className="relative flex min-h-[220px] flex-1 flex-col rounded-card border border-[var(--color-brand-border)] bg-white p-5">
      {/* Add-another-folder button, top-right of the panel */}
      <button
        type="button"
        onClick={onAddMore}
        title="Add more photos"
        aria-label="Add more photos"
        className="brand-focus absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-field border border-[var(--color-brand-border)] bg-white text-[var(--color-brand-terracotta)] hover:border-[var(--color-brand-outline)]"
      >
        <IconUpload size={16} />
      </button>

      <div className="pr-12">
        <div className="flex h-11 w-11 items-center justify-center rounded-field bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
          <IconFolder size={20} />
        </div>
        <h3 className="mt-3 truncate text-[16px] font-bold tracking-tight text-[var(--color-brand-ink)]">
          {headingName}
        </h3>
        <p className="type-body mt-0.5">
          {totalImages.toLocaleString("en-IN")} photo{totalImages === 1 ? "" : "s"} ready ·{" "}
          {groups.length} {groups.length === 1 ? "folder" : "folders"}
        </p>
        {skipped > 0 && (
          <p
            className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-[var(--color-brand-bg)] px-2 py-1 text-[12px] leading-relaxed text-[var(--color-brand-muted)]"
            title="RAW camera files and macOS sidecar/system files can't be displayed in a gallery."
          >
            <IconWarningCircle size={13} className="shrink-0" />
            {skipped.toLocaleString("en-IN")} file{skipped === 1 ? "" : "s"} skipped — RAW originals
            and system files aren&apos;t supported.
          </p>
        )}
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)]">
        <ul className="divide-y divide-[var(--color-brand-border)]">
          {groups.map((g, i) => (
            <li key={`${g.name}-${i}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <IconFolder size={15} className="shrink-0 text-[var(--color-brand-muted)]" />
                <span className="truncate text-[13px] font-medium text-[var(--color-brand-ink)]">
                  {g.name}
                </span>
                {g.pending && (
                  <span className="shrink-0 rounded-full bg-[var(--color-brand-warning-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--color-brand-warning)]">
                    Needs a home
                  </span>
                )}
              </div>
              <span className="shrink-0 text-[13px] tabular-nums text-[var(--color-brand-body-strong)]">
                {g.files.length.toLocaleString("en-IN")}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ── storage estimate / overrun notice (Monthly / Yearly plans) ── */

function StorageEstimateNotice({
  estimating,
  estimateGB,
  remainingGB,
  over,
  variant,
  afterQueue = false,
}: {
  estimating: boolean;
  estimateGB: number | null;
  /** Already net of the uploads running or queued ahead when `afterQueue`. */
  remainingGB: number | null;
  over: boolean;
  variant: UploadVariant;
  /** Uploads are running or queued ahead of this one. */
  afterQueue?: boolean;
}) {
  const sizeLabel = estimateGB !== null ? `~${formatSizeFromGB(estimateGB)}` : "—";
  // Named explicitly: the same selection estimates to wildly different totals
  // per tier, so a bare number with no tier attached invites the studio to read
  // a Web-tier figure as if it covered an originals run.
  const tierLabel = QUALITY_TIERS.find((t) => t.value === variant)?.label ?? "";

  if (over && estimateGB !== null) {
    return (
      <div className="border-t border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-6 py-3">
        <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-danger)]">
          <IconWarningCircle size={16} className="mt-0.5 shrink-0" />
          <p>
            This upload at <strong>{tierLabel}</strong> needs about{" "}
            <strong className="tabular-nums">{formatSizeFromGB(estimateGB)}</strong>, but you only have{" "}
            <strong className="tabular-nums">{formatSizeFromGB(remainingGB ?? 0)}</strong> left
            {afterQueue ? " once the uploads ahead of it finish" : ""}.{" "}
            <a
              href="/dashboard/events"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline decoration-[var(--color-brand-danger)]/50 underline-offset-2 hover:decoration-[var(--color-brand-danger)]"
            >
              Delete photos from older events
            </a>{" "}
            to free up space, reduce your selection, or go back and choose a
            lower quality tier.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-6 py-2.5 text-[13px] text-[var(--color-brand-body-strong)]">
      {estimating ? (
        <>
          <Spinner />
          <span>Estimating upload size…</span>
        </>
      ) : (
        <>
          <span>Estimated upload size at {tierLabel}:</span>
          <strong className="tabular-nums text-[var(--color-brand-ink)]">{sizeLabel}</strong>
          {remainingGB !== null && (
            <span className="tabular-nums">
              · {formatSizeFromGB(remainingGB)} left on your plan{afterQueue ? " after the uploads ahead" : ""}
            </span>
          )}
        </>
      )}
    </div>
  );
}

/* ── step 2 section shell ──────────────────────────────────────── */

/**
 * One titled block on the Preferences step. Exists so the two decisions on that
 * step (quality, then downloads) are visibly separate things with their own
 * explanation, now that the explanatory rail is gone and both share one column.
 */
function StepSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="text-[14px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">
        {title}
      </h3>
      <p className="type-body mt-1 mb-3">
        {description}
      </p>
      {children}
    </section>
  );
}

/* ── quality tier selector ─────────────────────────────────────── */

/**
 * The per-run quality choice, on step 2 directly above the size estimate it
 * drives — change a tier and the number underneath moves, which is the whole
 * reason the two belong on the same screen.
 *
 * Tiers the plan can't use are rendered DISABLED with the reason, never hidden:
 * a studio who cannot see them has no way to discover that upgrading would give
 * them their original files — which is the one decision this control exists to
 * inform. Which tiers those are depends on the plan, so the note underneath
 * names only what is actually withheld and says what the studio already has.
 *
 * The section heading lives in the StepSection wrapper, not here, so this
 * renders only the choice itself.
 */
function QualityTierSelector({
  value,
  onChange,
  archiveAllowed,
  originalAllowed,
  originalBlockedBy,
  weightNote,
}: {
  value: UploadVariant;
  onChange: (v: UploadVariant) => void;
  /** 4K: every plan, once plan usage has loaded. */
  archiveAllowed: boolean;
  /** Original: a storage plan, on an event without an upload limit. */
  originalAllowed: boolean;
  /** Why Original is withheld, for the note under the tiers; null while unknown or when it is not. */
  originalBlockedBy: "capped" | "plan" | null;
  /** Pay per event events with 4K selected: what one 4K photo uses. */
  weightNote: string | null;
}) {
  return (
    <div>
      <div role="radiogroup" aria-label="Upload quality" className="flex flex-col gap-2">
        {QUALITY_TIERS.map((tier) => {
          const disabled =
            (tier.value === "4096" && !archiveAllowed) || (tier.value === "original" && !originalAllowed);
          const selected = value === tier.value;
          return (
            <button
              key={tier.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(tier.value)}
              className={`brand-focus flex items-start gap-3 rounded-field border px-4 py-3 text-left transition-colors ${
                selected
                  ? "border-[var(--color-brand-terracotta)] bg-white shadow-[0_0_0_1px_var(--color-brand-terracotta)]"
                  : "border-[var(--color-brand-border)] bg-white hover:border-[var(--color-brand-outline)]"
              } ${disabled ? "cursor-not-allowed opacity-55 hover:border-[var(--color-brand-border)]" : ""}`}
            >
              <span
                aria-hidden
                className={`mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                  selected
                    ? "border-[var(--color-brand-terracotta)]"
                    : "border-[var(--color-brand-outline)]"
                }`}
              >
                {selected && (
                  <span className="h-[7px] w-[7px] rounded-full bg-[var(--color-brand-terracotta)]" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[14px] font-semibold leading-snug text-[var(--color-brand-ink)]">
                    {tier.label}
                  </span>
                </span>
                {tier.detail && (
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
                    {tier.detail}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {weightNote && (
        <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">{weightNote}</p>
      )}
      {/* Names only what is withheld and why. On a pay per event event no plan
          change brings Original to it, so there is nothing to link to. */}
      {originalBlockedBy === "capped" && (
        <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
          Original file is not available on pay per event events. Upload at 4K instead.
        </p>
      )}
      {originalBlockedBy === "plan" && (
        <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
          Original file needs a storage plan.{" "}
          <a
            href="/dashboard/billing"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2"
          >
            See plans
          </a>
        </p>
      )}
    </div>
  );
}

/* ── archive-tier run warning ──────────────────────────────────── */

/**
 * Shown on step 2 before an archive-tier run starts.
 *
 * The existing beforeunload guard was written for a run measured in minutes.
 * An originals run of a full event moves tens of gigabytes and takes hours, and
 * the browser will not keep uploading from a closed tab or a sleeping machine.
 * A studio who finds that out from a dialog on the way out has already lost the
 * afternoon; they should hear it before they commit.
 */
function ArchiveRunNotice({ variant }: { variant: UploadVariant }) {
  const tier = QUALITY_TIERS.find((t) => t.value === variant);
  return (
    <div className="border-t border-[var(--color-brand-terracotta)]/20 bg-[var(--color-brand-terracotta-soft)] px-6 py-3">
      <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-[var(--color-brand-terracotta-deep)]">
        <IconMonitor size={16} className="mt-0.5 shrink-0" />
        <p>
          <strong>{tier?.label}</strong> will take considerably longer than an HD upload —{" "}
          <strong>Leave this tab open</strong> until it
          finishes.
        </p>
      </div>
    </div>
  );
}

/* ── quality-tier change confirmation ──────────────────────────── */

/**
 * Shown when a studio moves this event off the tier it has already been
 * uploaded at.
 *
 * Deliberately short. This is not a warning — mixing tiers is allowed and the
 * gallery handles it — it exists so the decision is made knowingly rather than
 * by a stray click on a selector that was pre-filled from last time.
 */
function TierChangeConfirm({
  from,
  to,
  onConfirm,
  onCancel,
}: {
  from: UploadVariant;
  to: UploadVariant;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const label = (v: UploadVariant) => QUALITY_TIERS.find((t) => t.value === v)?.label ?? v;
  return (
    <div
      className="fixed inset-0 z-(--layer-nested) flex items-center justify-center p-5"
      style={{ background: "rgba(31,26,14,0.55)" }}
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tier-change-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] rounded-card bg-white p-6 shadow-[0_20px_60px_rgba(20,20,30,0.22)]"
      >
        <div
          id="tier-change-title"
          className="text-[15px] font-bold text-[var(--color-brand-ink)]"
        >
          Change upload quality?
        </div>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-brand-body-strong)]">
          This event was uploaded at <strong>{label(from)}</strong>. New photos will be{" "}
          <strong>{label(to)}</strong>, so the gallery will hold both.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="brand-focus cursor-pointer rounded-field border border-[var(--color-brand-border)] px-4 py-2 text-[12.5px] font-semibold text-[var(--color-brand-ink)]"
          >
            Keep {label(from)}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="brand-focus cursor-pointer rounded-field bg-[var(--color-brand-terracotta-deep)] px-4 py-2 text-[12.5px] font-semibold text-white"
          >
            Change
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── §5d popup — name this folder ──────────────────────────────── */

function NameFolderPopup({
  defaultValue,
  onConfirm,
  onCancel,
}: {
  defaultValue: string;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(defaultValue);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <PopupShell onClose={onCancel} labelledBy="name-folder-title">
      <h3 id="name-folder-title" className="text-[16px] font-bold tracking-tight text-[var(--color-brand-ink)]">
        Name this folder
      </h3>
      <p className="type-body mt-1">
        These photos will be grouped under one folder.
      </p>
      <input
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onConfirm(value);
          }
        }}
        aria-label="Folder name"
        className="brand-focus mt-4 block w-full rounded-field border border-[var(--color-brand-control)] bg-white px-3.5 py-2.5 text-[14px] text-[var(--color-brand-ink)] outline-none"
      />
      <div className="mt-5 flex justify-end gap-2.5">
        <Button variant="secondary"
          type="button"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => onConfirm(value)}
        >
          Confirm
        </Button>
      </div>
    </PopupShell>
  );
}

/* ── §5c popup — where should uncategorised photos go? ─────────── */

function MixedFolderPopup({
  subfolderNames,
  looseCount,
  onPickExisting,
  onCreate,
  onSkip,
  onClose,
}: {
  subfolderNames: string[];
  looseCount: number;
  onPickExisting: (name: string) => void;
  onCreate: (name: string) => void;
  onSkip: () => void;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  return (
    <PopupShell onClose={onClose} labelledBy="mixed-folder-title">
      <h3 id="mixed-folder-title" className="text-[16px] font-bold tracking-tight text-[var(--color-brand-ink)]">
        Where should uncategorised photos go?
      </h3>
      <p className="type-body mt-1">
        {looseCount.toLocaleString("en-IN")} photo{looseCount === 1 ? "" : "s"} sit loose at the top level of your
        folder. Choose a home for them.
      </p>

      {subfolderNames.length > 0 && (
        <div className="mt-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            Use an existing folder
          </div>
          <div className="flex flex-wrap gap-2">
            {subfolderNames.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => onPickExisting(name)}
                className="brand-focus inline-flex items-center gap-1.5 rounded-full border border-[var(--color-brand-border)] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[var(--color-brand-ink)] hover:border-[var(--color-brand-terracotta)] hover:bg-[var(--color-brand-terracotta-soft)]"
              >
                <IconFolder size={13} className="text-[var(--color-brand-muted)]" />
                {name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-4">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
          Or create a new folder
        </div>
        <div className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newName.trim()) {
                e.preventDefault();
                onCreate(newName.trim());
              }
            }}
            placeholder="e.g. Candids"
            aria-label="New folder name"
            className="brand-focus h-10 min-w-0 flex-1 rounded-field border border-[var(--color-brand-control)] bg-white px-3 text-[14px] text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)]/70"
          />
          <Button
            type="button"
            disabled={!newName.trim()}
            onClick={() => onCreate(newName.trim())}
            className="shrink-0"
          >
            Create
          </Button>
        </div>
      </div>

      <div className="mt-5 flex justify-end">
        <button
          type="button"
          onClick={onSkip}
          className="brand-focus inline-flex h-9 items-center rounded-field px-3 text-[12.5px] font-medium text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)]"
        >
          Skip these photos
        </button>
      </div>
    </PopupShell>
  );
}

/** Shared centered popup card with scale+fade-in (§5c/§5d). */
function PopupShell({
  children,
  onClose,
  labelledBy,
}: {
  children: React.ReactNode;
  onClose: () => void;
  labelledBy: string;
}) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onClose}
        className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/30 backdrop-blur-[1px]"
      />
      <div className="popup-pop relative max-h-[90vh] w-full max-w-[420px] overflow-y-auto rounded-card border border-[var(--color-brand-border)] bg-white p-5 shadow-menu">
        {children}
      </div>
    </div>
  );
}

/* ── helpers ───────────────────────────────────────────────────── */

// The selection rules (RAW and junk filtering, the default folder name, folder
// grouping) live in lib/r2-upload/selection.ts, shared with the studio app.
// These wrappers adapt `File` to the plain shape those rules work on
// (`webkitRelativePath` -> `relativePath`) and map the result back.

type PickedFile = SelectedFile & { file: File };

function toSelected(f: File): PickedFile {
  return {
    name: f.name,
    size: f.size,
    lastModified: f.lastModified,
    type: f.type,
    relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? "",
    file: f,
  };
}

function filterImages(files: File[]): { kept: File[]; skipped: number } {
  const { kept, skipped } = filterSelectedImages(files.map(toSelected));
  return { kept: kept.map((p) => p.file), skipped };
}

function analyze(files: File[], firstRoot: string | null): Analysis {
  const a = analyzeSelection(files.map(toSelected), firstRoot);
  return {
    kind: a.kind,
    folderName: a.folderName,
    subGroups: a.subGroups.map((g) => ({ name: g.name, files: g.files.map((p) => p.file) })),
    looseFiles: a.looseFiles.map((p) => p.file),
  };
}

function relParts(f: File): string[] {
  return selectionRelParts(toSelected(f));
}

export async function walkDirectoryItems(items: DataTransferItemList): Promise<File[]> {
  const out: File[] = [];
  const entries: Array<unknown> = [];
  for (let i = 0; i < items.length; i++) {
    const entry = (items[i] as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }
  for (const e of entries) {
    await walkEntry(e as FsEntry, out, "");
  }
  return out;
}

type FsEntry = {
  isDirectory: boolean;
  isFile: boolean;
  name: string;
  file?: (cb: (f: File) => void, errCb?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FsEntry[]) => void, errCb?: (e: unknown) => void) => void };
};

/**
 * `readEntries` returns a directory's children in batches (Chrome caps each
 * batch at 100) and must be called again until it hands back an empty array.
 * Reading it once silently truncates every dropped folder to its first 100 files.
 */
async function readAllEntries(entry: FsEntry): Promise<FsEntry[]> {
  const reader = entry.createReader!();
  const all: FsEntry[] = [];
  for (;;) {
    const batch: FsEntry[] = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function walkEntry(entry: FsEntry, out: File[], prefix: string): Promise<void> {
  if (entry.isFile && entry.file) {
    return new Promise((resolve) => {
      entry.file!((f) => {
        Object.defineProperty(f, "webkitRelativePath", {
          value: prefix ? `${prefix}/${entry.name}` : entry.name,
          writable: false,
        });
        out.push(f);
        resolve();
      });
    });
  }
  if (entry.isDirectory && entry.createReader) {
    const children = await readAllEntries(entry);
    for (const c of children) {
      await walkEntry(c, out, prefix ? `${prefix}/${entry.name}` : entry.name);
    }
  }
}

/* ── illustration + icons ──────────────────────────────────────── */

/**
 * Parent folder → child folders, built from the same `FolderIcon` and brand
 * tokens as the rest of the modal (it used to be a hand-drawn SVG in a
 * terracotta palette that appears nowhere else in this dialog).
 */
function UploadIllustration({ eventType }: { eventType: string | null }) {
  return (
    <div className="rounded-field border border-[var(--color-brand-border)] bg-white px-3 py-4">
      <div className="flex flex-col items-center">
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--color-brand-terracotta-soft)] px-2.5 py-1.5 text-[12px] font-semibold text-[var(--color-brand-terracotta-deep)]">
          <IconFolder size={14} />
          Your event folder
        </span>
        <span className="h-3 w-px bg-[var(--color-brand-border)]" aria-hidden />
      </div>
      <div className="flex items-start justify-center">
        {exampleFoldersFor(eventType).map((label, i) => (
          <div key={label} className="flex min-w-0 flex-1 flex-col items-center">
            {/* Connector: a horizontal rail across the three children, with the
                outer halves trimmed so it reads as a bracket, not a full line. */}
            <span className="flex h-px w-full items-center" aria-hidden>
              <span className={`h-px flex-1 ${i === 0 ? "bg-transparent" : "bg-[var(--color-brand-border)]"}`} />
              <span className={`h-px flex-1 ${i === 2 ? "bg-transparent" : "bg-[var(--color-brand-border)]"}`} />
            </span>
            <span className="h-3 w-px bg-[var(--color-brand-border)]" aria-hidden />
            <IconFolder size={16} className="text-[var(--color-brand-muted)]" />
            <span className="mt-1 max-w-full truncate text-[11px] font-medium text-[var(--color-brand-muted)]">
              {label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

