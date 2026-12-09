"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, putBlobToPresignedUrl } from "@/lib/api";
import { uploadCacheControlFor } from "@/lib/upload-cache-control";
import { GuestAuthError, presignGuestUploads, recordConsent, searchSelfie, validateSelfie } from "@/lib/guest-api";
import { getFaceFilter } from "@/lib/face-filter/api";
import { whenVisible } from "@/lib/media-actions";
import { reportBug } from "@/lib/report-bug";
import { AmbientBackdrop } from "../AmbientBackdrop";
import { useEventTheme } from "../EventThemeContext";
import { POLICY_VERSION, POLICY_VERSION_FACE_FILTER, usePolicy } from "../policy/PolicyContext";
import {
  IconScanFace,
  IconCameraOff,
  IconBrowser,
  IconCopy,
  IconSmiley,
  IconCheck,
  IconLock,
} from "@/components/ui/icons";
import { setCachedMediaIds } from "@/lib/guest-auth";
import { toFriendlyError } from "@/lib/selfie-errors";
import { SHARPNESS_SIZE, laplacianVariance, lumaFromRgba, sharpnessRegion } from "@/lib/selfie-sharpness";

type Phase = "consent" | "processing" | "error";

/**
 * Screen 2–3 · Face scan — consent + live camera merged into one screen, then
 * upload + validate. Themed to the event's style_variant. The selfie is
 * captured as JPEG and uploaded direct to R2 via the presign endpoint, then
 * validated against the face-search worker (retake on failure). The actual
 * face search — and the matched-photos reveal — happens after handoff, in the
 * Lounge (`LoungeGallery`'s own mediaIds-resolution effect), not here.
 */
export function ScanFlow({
  guestName,
  secondary,
  onComplete,
}: {
  guestName?: string;
  /**
   * The way off this screen that is not a selfie. Always present: a Guest whose
   * browser cannot reach the camera, or who simply does not want to be
   * face-matched, must never be trapped here — and the Guest policy already
   * says face search is optional.
   *
   * The parent decides what it means. From the entry flow it is "Skip for now"
   * (remembered server-side, so the Guest is not asked again); from inside the
   * gallery it is "Back to gallery", which touches nothing.
   */
  secondary: { label: string; onSelect: () => void; note?: string };
  /** Called once the selfie is uploaded and validated (search + match happen
   *  after handoff, in the Lounge). `selfieId` seeds `session.selfie_id` so
   *  the Lounge can run its own search. */
  onComplete: (selfieUrl: string, selfieId: string) => void;
}) {
  const { theme: t, event, uniqueIdentifier } = useEventTheme();
  const { openPolicy } = usePolicy();
  const bookingId = event.booking_id;

  const [phase, setPhase] = useState<Phase>("consent");
  const [agreed, setAgreed] = useState(false);
  // "I'm 18 or older": a separate box above the consent (v1.5/v1.6). The camera
  // starts, and consent is logged, only once BOTH are ticked.
  const [ageOk, setAgeOk] = useState(false);
  const consented = agreed && ageOk;
  const [pct, setPct] = useState(0);
  const [target, setTarget] = useState(0);
  const [status, setStatus] = useState("Uploading your selfie…");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  /** The Studio switched face search off while this Guest was on this screen.
   *  Retaking would fail identically, so the error view offers the gallery. */
  const [faceSearchOff, setFaceSearchOff] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  // Camera permission gate: a blocking pop-up shown over the camera screen when
  // the live camera can't start. Camera access is strictly required to proceed.
  const [camGate, setCamGate] = useState<CamGate>(null);
  const [camAttempt, setCamAttempt] = useState(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const capturingRef = useRef(false);
  const [capturing, setCapturing] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  /**
   * The policy version of a consent that ticked but could not be logged yet.
   * Logged again before the selfie is uploaded — the one moment the
   * connection is known to be needed and working — so the audit record exists
   * before anything is processed, even when the tick itself coincided with a
   * dropped request (the camera permission prompt opens at that same instant).
   */
  const pendingConsent = useRef<{ policyVersion: string; attempts: number } | null>(null);
  /** The tick's own logging, while it is still retrying. */
  const consentInFlight = useRef<Promise<void> | null>(null);

  /**
   * The face filter is on for this event, as the BACKEND answers it: its own
   * switch, the event's Face filter switch and face search, all at once. The
   * event's switch alone would not do, because it defaults to on everywhere,
   * long before the backend's is.
   *
   * It continues the consent paragraph by ONE sentence, and records the
   * consent against `v1.4` instead of `v1.2` (see PolicyContext). Asked once,
   * when this screen opens. Until the answer lands the base sentence shows,
   * which is still true; and once the Guest has ticked, a late answer changes
   * nothing, so the version recorded is always the wording that was on screen
   * at the tick.
   */
  const [faceFilterNotice, setFaceFilterNotice] = useState(false);
  const agreedRef = useRef(false);
  useEffect(() => {
    agreedRef.current = consented;
  }, [consented]);
  useEffect(() => {
    let cancelled = false;
    // "mine": a Guest with no selfie gets a cheap answer (no chips are built),
    // and a host rescanning is asked about their own photos only.
    getFaceFilter(uniqueIdentifier, { scope: "mine" })
      .then((res) => {
        if (cancelled || agreedRef.current) return;
        const block = res.face_filter;
        setFaceFilterNotice(!!block && "enabled" in block && block.enabled === true);
      })
      .catch(() => {
        /* no answer: the base sentence stands, and it is true either way */
      });
    return () => {
      cancelled = true;
    };
  }, [uniqueIdentifier]);

  // Smoothly climb the displayed percentage toward the current stage target.
  useEffect(() => {
    const id = setInterval(() => {
      setPct((p) => (p < target ? Math.min(p + 2, target) : p));
    }, 40);
    return () => clearInterval(id);
  }, [target]);

  // Live camera once consent is given (ticking the checkbox starts it); stop
  // tracks when consent is withdrawn, phase moves on, or on unmount. Re-runs
  // on each retry (camAttempt) so the gate's "try again" can re-request, and
  // again on a retake (phase drops back to "consent" with `agreed` still true).
  useEffect(() => {
    if (!consented || phase !== "consent") return;
    let cancelled = false;
    let stream: MediaStream | null = null;

    const fail = (reason: CameraFailReason, err?: unknown) => {
      if (cancelled) return;
      const name = err instanceof Error ? err.name : undefined;
      // Raise the blocking permission pop-up — there is no way past it but to
      // grant camera access (or switch browsers, for the unsupported case).
      setCamGate(reason === "unsupported" ? { kind: "unsupported" } : { kind: "blocked", reason, name });
    };

    (async () => {
      // getUserMedia only exists in a secure context; it's undefined on plain
      // HTTP and in stripped-down in-app webviews (Instagram / WhatsApp browser).
      if (!navigator.mediaDevices?.getUserMedia) {
        fail("unsupported");
        return;
      }
      try {
        // Race a timeout so a suppressed/disabled permission prompt that never
        // resolves can't trap the guest on a black screen (the reported bug).
        // Ask for a real resolution: with no size the browser picks its default
        // (often 640x480), and a small frame is a soft one. `ideal` never fails a
        // camera that cannot do it; it just gets the closest size it has.
        stream = await getUserMediaWithTimeout(
          { video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
          12_000,
        );
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        setCamGate(null); // camera is live — dismiss any pop-up from a prior try
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        fail(err instanceof Error && err.name === "TimeoutError" ? "timeout" : "denied", err);
      }
    })();
    return () => {
      cancelled = true;
      if (stream) stream.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    };
  }, [consented, phase, camAttempt]);

  function resetProgress() {
    setPct(0);
    setTarget(0);
    setStatus("Uploading your selfie…");
  }

  /**
   * Log a consent, retrying a dropped request twice (after 1 s and 3 s, and
   * only while the tab is visible). An answer from the server — an auth or
   * validation error — is not retried: asking again would get the same answer.
   * What could not be logged stays pending for `runPipeline`.
   */
  async function logConsent(policyVersion: string): Promise<void> {
    let lastErr: unknown;
    const previous = pendingConsent.current?.attempts ?? 0;
    for (let attempt = 0; attempt < CONSENT_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, CONSENT_RETRY_MS[attempt - 1]));
        await whenVisible();
      }
      try {
        await recordConsent(uniqueIdentifier, { policy_version: policyVersion, age_confirmed: true });
        pendingConsent.current = null;
        return;
      } catch (err) {
        lastErr = err;
        if (err instanceof ApiError || err instanceof GuestAuthError) break;
      }
    }
    pendingConsent.current = { policyVersion, attempts: previous + CONSENT_ATTEMPTS };
    throw lastErr;
  }

  /** The last chance for a pending consent, just before the selfie goes up.
   *  Never blocks the scan; a consent still unlogged after this is reported. */
  async function flushPendingConsent(): Promise<void> {
    // A quick capture can land while the tick's own retries are still going;
    // let them finish first, so a failure there isn't missed.
    await consentInFlight.current;
    consentInFlight.current = null;
    const pending = pendingConsent.current;
    if (!pending) return;
    try {
      await logConsent(pending.policyVersion);
    } catch (err) {
      void reportBug("Face scan — consent log failed", {
        Event: uniqueIdentifier,
        Booking: bookingId,
        "Error message": err instanceof Error ? err.message : String(err),
        Attempts: pendingConsent.current?.attempts,
        Online: typeof navigator !== "undefined" ? String(navigator.onLine) : undefined,
        Tab: typeof document !== "undefined" ? document.visibilityState : undefined,
      });
      pendingConsent.current = null; // reported once; don't report it again on a retake
    }
  }

  async function runPipeline(blob: Blob, previewUrl: string) {
    setPreview(previewUrl);
    setPhase("processing");
    resetProgress();
    await flushPendingConsent();
    try {
      setTarget(35);
      setStatus("Uploading your selfie…");
      const selfieId = crypto.randomUUID();
      // `no_store`: the selfie is deleted once it has been matched, so no cache
      // may keep a copy. The presign answer names the header to send, and an
      // older backend that names none gets today's upload unchanged.
      const { uploads } = await presignGuestUploads(uniqueIdentifier, bookingId, [
        { filename: `${selfieId}.jpeg`, content_type: "image/jpeg", no_store: true },
      ]);
      const up = uploads[0];
      await putBlobToPresignedUrl(up.presigned_url, blob, "image/jpeg", undefined, uploadCacheControlFor(up));

      setTarget(90);
      setStatus("Checking your photo…");
      await validateSelfie(uniqueIdentifier, { selfie_id: selfieId, selfie_url: up.public_url });

      setTarget(80);
      setStatus("Matching faces…");
      const res = await searchSelfie(uniqueIdentifier, { selfie_id: selfieId, booking_id: bookingId });
      const ids = res.data || [];
      // Cache the matched set for this tab session so the lounge has something
      // to paint on first render; it re-runs the search itself on mount and
      // overwrites this, and a rescan overwrites it here.
      setCachedMediaIds(uniqueIdentifier, ids);

      setTarget(100);
      setStatus("Match complete");
      // Brief beat at 100% before handoff to Lounge.
      window.setTimeout(() => {
        onComplete(up.public_url, selfieId);
      }, 750);
    } catch (err) {
      const { message, faceSearchDisabled } = toFriendlyError(err);
      setErrorMsg(message);
      setFaceSearchOff(faceSearchDisabled);
      setPhase("error");
    }
  }

  /**
   * The sharpest of a few frames over ~0.4 s, not the one frame under the tap:
   * a single grabbed frame is often motion-blurred, and blur was the main
   * reason selfies were rejected (see lib/selfie-sharpness.ts). Only the
   * middle of each frame is scored, and only the best frame is kept at full
   * size, so this costs a few small canvases.
   */
  async function capture() {
    const v = videoRef.current;
    if (!v || !v.videoWidth || capturingRef.current) return;
    capturingRef.current = true;
    setCapturing(true);
    try {
      await captureSharpest(v);
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }

  async function captureSharpest(v: HTMLVideoElement) {
    const maxDim = 1080;
    const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(v.videoWidth * scale);
    canvas.height = Math.round(v.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const probe = document.createElement("canvas");
    probe.width = probe.height = SHARPNESS_SIZE;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    let best = -1;
    for (let i = 0; i < FRAMES_TO_SCORE; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, FRAME_GAP_MS));
      if (!pctx) {
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        break;
      }
      const r = sharpnessRegion(v.videoWidth, v.videoHeight);
      pctx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, SHARPNESS_SIZE, SHARPNESS_SIZE);
      const px = pctx.getImageData(0, 0, SHARPNESS_SIZE, SHARPNESS_SIZE).data;
      const score = laplacianVariance(lumaFromRgba(px, SHARPNESS_SIZE * SHARPNESS_SIZE), SHARPNESS_SIZE, SHARPNESS_SIZE);
      if (score > best) {
        best = score;
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      }
    }
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setErrorMsg("Couldn’t capture the photo. Please retake.");
          setPhase("error");
          return;
        }
        void runPipeline(blob, canvas.toDataURL("image/jpeg", 0.6));
      },
      "image/jpeg",
      0.8,
    );
  }

  /**
   * Ticking the consent checkbox both records the audit-trail proof and starts
   * the camera (the camera-starting effect above is gated on `agreed`).
   * Fire-and-forget: the tick itself is the consent, so a logging failure must
   * never block the scan (we report it instead). Un-ticking stops the camera;
   * re-ticking records consent again, which is fine — it's genuinely a fresh
   * consent event.
   */
  function toggleAgreed() {
    // The request is sent from the handler, not from inside a state updater:
    // React may call an updater more than once, and each call was a POST.
    const next = !agreed;
    setAgreed(next);
    if (next && ageOk) recordBothTicked();
  }

  function toggleAge() {
    const next = !ageOk;
    setAgeOk(next);
    if (next && agreed) recordBothTicked();
  }

  /** Both boxes are now ticked: that is the consent (v1.5, or v1.6 with the face filter sentence). */
  function recordBothTicked() {
    // A failure here is not reported yet: it stays pending and is retried
    // before the selfie is uploaded (see `pendingConsent`).
    consentInFlight.current = logConsent(faceFilterNotice ? POLICY_VERSION_FACE_FILTER : POLICY_VERSION).catch(() => {});
  }

  /* ── views ──────────────────────────────────────────────────────────── */

  if (phase === "consent") {
    return (
      <Shell guestName={guestName}>
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-7">
          {/* viewfinder — inert placeholder pre-consent, live once agreed */}
          <div className="relative">
            {consented && <span className="fx-glow-pulse absolute -inset-3 rounded-[32px]" style={{ background: t.accentWash, filter: "blur(22px)" }} />}
            <div className="relative overflow-hidden" style={{ width: 248, height: 300, borderRadius: 26, background: t.viewer, boxShadow: t.shadow }}>
              {consented ? (
                <>
                  <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover" style={{ transform: "scaleX(-1)" }} />
                  <Brackets />
                </>
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <IconSmiley size={40} style={{ color: t.faint }} />
                </div>
              )}
            </div>
          </div>

          <div className="fx-blur-in flex flex-col gap-1.5 text-center">
            <h1 className="text-[24px] font-extrabold leading-[1.2] tracking-[-0.02em]" style={{ color: t.text }}>
              Let’s find you in the photos
            </h1>
            <p className="text-[13px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
              {consented ? "Center your face in the frame, then capture." : "Good light, face centered, no sunglasses."}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {/* 18+ box, then the consent box — directly under the viewfinder; ticking both starts the camera */}
          <button
            type="button"
            onClick={toggleAge}
            aria-pressed={ageOk}
            className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-2xl p-3.5 text-left transition-colors"
            style={{ background: ageOk ? t.accentWash : t.card, border: `1px solid ${ageOk ? t.brand : t.border}` }}
          >
            <Checkbox checked={ageOk} />
            <span className="text-[12.5px] font-semibold leading-[1.45]" style={{ color: t.text }}>
              I&rsquo;m 18 or older.
            </span>
          </button>
          <button
            type="button"
            onClick={toggleAgreed}
            className="flex cursor-pointer items-start gap-3 rounded-2xl p-3.5 text-left transition-colors"
            style={{ background: agreed ? t.accentWash : t.card, border: `1px solid ${agreed ? t.brand : t.border}` }}
          >
            <Checkbox checked={agreed} />
            {/* ONE paragraph, one colour and weight: the face filter sentence
                continues the consent rather than sitting under it as a muted
                aside, because it is part of what the Guest agrees to. The
                exact words are versioned (v1.5 / v1.6, see PolicyContext), so
                any edit here is a new version. */}
            <span className="text-[12.5px] font-semibold leading-[1.45]" style={{ color: t.text }}>
              I agree to let Vyavasth use my selfie to find my photos in this gallery. My selfie is deleted right after matching, and the face
              template made from it is kept until this gallery is deleted or I remove it.
              {faceFilterNotice &&
                " Faces in this gallery’s photos, including mine, are also used to let guests filter the photos they can already see."}
            </span>
          </button>

          {/* Agreed but not 18+: face search is not for them; browsing is. */}
          {agreed && !ageOk && (
            <p role="status" className="px-1 text-center text-[12px] font-bold leading-[1.45]" style={{ color: t.text }}>
              Face search is for guests 18 and over. You can still browse every photo.
            </p>
          )}

          {/* Consent moment: the three policies, inline + underlined. */}
          <p className="px-1 text-center text-[11px] font-semibold leading-[1.5]" style={{ color: t.faint }}>
            By continuing you agree to our{" "}
            <button type="button" onClick={() => openPolicy("terms")} className="underline underline-offset-2" style={{ color: t.muted }}>
              Terms of Service
            </button>
            ,{" "}
            <button type="button" onClick={() => openPolicy("privacy")} className="underline underline-offset-2" style={{ color: t.muted }}>
              Privacy Policy
            </button>{" "}
            &amp;{" "}
            <button type="button" onClick={() => openPolicy("cookies")} className="underline underline-offset-2" style={{ color: t.muted }}>
              Cookies
            </button>
            .
          </p>

          <button
            type="button"
            onClick={() => void capture()}
            disabled={!consented || capturing}
            className="cta-shine flex w-full cursor-pointer items-center justify-center gap-2 rounded-full py-4 text-[15px] font-extrabold transition-transform hover:-translate-y-0.5 active:scale-[0.99]"
            style={{
              background: consented ? t.brand : t.sunken,
              color: consented ? t.onBrand : t.faint,
              cursor: consented ? "pointer" : "not-allowed",
            }}
          >
            <IconScanFace size={18} /> Capture selfie
          </button>
          {/* Where "Verifying your face is required to view your photos." used
              to be. It was never true — the Guest policy says face search is
              optional — and it left a Guest whose browser cannot reach the
              camera with nowhere to go. Shown before and after the consent
              tick: deciding not to scan is not a thing you should have to
              consent to first. */}
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={secondary.onSelect}
              className="cursor-pointer px-4 py-2.5 text-center text-[13px] font-bold"
              style={{ color: agreed && !ageOk ? t.brand : t.muted }}
            >
              {secondary.label}
            </button>
            {secondary.note && (
              <span className="text-center text-[11.5px] font-semibold" style={{ color: t.faint }}>
                {secondary.note}
              </span>
            )}
          </div>
        </div>
        {camGate && (
          <PermissionGate gate={camGate} onRetry={() => setCamAttempt((n) => n + 1)} secondary={secondary} />
        )}
      </Shell>
    );
  }

  if (phase === "processing") {
    const shown = Math.min(pct, 100);
    return (
      <Shell guestName={guestName}>
        <div className="flex flex-1 flex-col items-center justify-center gap-7 px-7">
          <div className="relative">
            <span className="fx-glow-pulse absolute -inset-3 rounded-[32px]" style={{ background: t.accentWash, filter: "blur(22px)" }} />
            <div className="relative overflow-hidden" style={{ width: 248, height: 300, borderRadius: 26, background: t.viewer, boxShadow: t.shadow }}>
              {preview && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="" className="h-full w-full object-cover opacity-90" style={{ transform: "scaleX(-1)" }} />
              )}
              <div className="absolute inset-0" style={{ background: "radial-gradient(120% 80% at 50% 35%, transparent 38%, rgba(23,17,10,0.72) 100%)" }} />
              <div className="scan-laser absolute inset-x-0 top-0" style={{ height: 3, background: `linear-gradient(90deg, transparent, ${t.brand}, transparent)`, boxShadow: `0 0 14px 2px ${t.brand}` }} />
              <Brackets />
            </div>
          </div>
          <div className="flex w-full flex-col items-center gap-1.5 text-center">
            <div className="text-[52px] font-extrabold leading-none tracking-[-0.03em]" style={{ color: t.brand }}>{shown}%</div>
            <div className="flex items-center gap-1.5 text-[14px] font-bold" style={{ color: t.text }}>
              {status}
              <span className="fx-dots inline-flex items-center gap-[3px]">
                <span className="h-[3px] w-[3px] rounded-full" style={{ background: t.brand }} />
                <span className="h-[3px] w-[3px] rounded-full" style={{ background: t.brand }} />
                <span className="h-[3px] w-[3px] rounded-full" style={{ background: t.brand }} />
              </span>
            </div>
            <div className="mt-3 h-[7px] w-full overflow-hidden rounded-full" style={{ background: t.sunken }}>
              <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${shown}%`, background: `linear-gradient(90deg, ${t.brandDeep}, ${t.brand})` }} />
            </div>
          </div>
        </div>
        <div className="flex items-center justify-center gap-2 px-7 pb-[max(1.5rem,env(safe-area-inset-bottom))]" style={{ color: t.faint }}>
          <IconLock size={13} />
          <span className="text-center text-[12px] font-semibold">Your selfie is saved to your gallery profile to match your photos — rescan anytime.</span>
        </div>
      </Shell>
    );
  }

  // error — retake goes back to "consent" with `agreed` still true, which
  // re-triggers the camera-starting effect for a fresh stream.
  return (
    <Shell guestName={guestName}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <span className="fx-pop flex h-20 w-20 items-center justify-center rounded-full" style={{ background: t.errorSoft, color: t.error }}>
          <IconSmiley size={36} style={{ color: t.error }} />
        </span>
        <h1 className="text-[22px] font-extrabold tracking-[-0.02em]" style={{ color: t.text }}>Let’s try that again</h1>
        <p className="max-w-[340px] text-[14px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
          {errorMsg ?? "Something went wrong. Please retake your selfie."}
        </p>
      </div>
      <div className="flex flex-col gap-2.5 px-7 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* Face search switched off under the Guest's feet: a retake would fail
            in exactly the same way, so the only button offered is the one that
            gets them into the gallery. For a Guest who arrived at this screen
            on entry, `secondary` also records the skip, which is what they have
            effectively just done. */}
        {faceSearchOff ? (
          <button
            type="button"
            onClick={secondary.onSelect}
            className="cta-shine flex w-full cursor-pointer items-center justify-center gap-2 rounded-full py-4 text-[15px] font-extrabold transition-transform hover:-translate-y-0.5 active:scale-[0.99]"
            style={{ background: t.brand, color: t.onBrand }}
          >
            Continue to the gallery
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                resetProgress();
                setPhase("consent");
              }}
              className="cta-shine flex w-full cursor-pointer items-center justify-center gap-2 rounded-full py-4 text-[15px] font-extrabold transition-transform hover:-translate-y-0.5 active:scale-[0.99]"
              style={{ background: t.brand, color: t.onBrand }}
            >
              <IconScanFace size={18} /> Retake
            </button>
            <button
              type="button"
              onClick={secondary.onSelect}
              className="w-full cursor-pointer py-2.5 text-center text-[13px] font-bold"
              style={{ color: t.muted }}
            >
              {secondary.label}
            </button>
          </>
        )}
      </div>
    </Shell>
  );
}

/* ── consent logging ────────────────────────────────────────────────────── */

/** Tries per consent log: the first, then two retries. */
const CONSENT_ATTEMPTS = 3;
/** Selfie capture: frames scored for sharpness, and the gap between them (~0.4 s in all). */
const FRAMES_TO_SCORE = 5;
const FRAME_GAP_MS = 90;

/** Waits before each retry. */
const CONSENT_RETRY_MS = [1_000, 3_000];

/* ── camera access ──────────────────────────────────────────────────────── */

type CameraFailReason = "unsupported" | "timeout" | "denied";

/** State of the blocking camera pop-up. `null` = camera is (or may be) live. */
type CamGate =
  | null
  | { kind: "blocked"; reason: CameraFailReason; name?: string }
  | { kind: "unsupported" };

/**
 * getUserMedia that rejects with a `TimeoutError` if it neither resolves nor
 * rejects within `ms`. Some Android browsers (Realme/ColorOS Chrome) leave the
 * promise pending when the permission prompt is suppressed — without this the
 * guest is stuck on a black camera with a no-op capture button. A stream that
 * arrives after the timeout is stopped so the camera indicator goes back off.
 */
function getUserMediaWithTimeout(constraints: MediaStreamConstraints, ms: number): Promise<MediaStream> {
  return new Promise<MediaStream>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const e = new Error("getUserMedia timed out");
      e.name = "TimeoutError";
      reject(e);
    }, ms);
    navigator.mediaDevices.getUserMedia(constraints).then(
      (s) => {
        if (settled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(s);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/** Content for the camera pop-up: a title, supporting body, and (optionally)
 *  numbered steps to re-enable camera access. */
function gateContent(gate: Exclude<CamGate, null>): { title: string; body: string; steps?: string[] } {
  if (gate.kind === "unsupported") {
    return {
      title: "Open in a different browser",
      body: "This page can’t reach the camera here — it may be running inside another app’s in-app browser. Open the link in Chrome (Android) or Safari (iPhone) to continue.",
    };
  }
  const enableSteps = [
    "Tap the lock or ⋮ icon in your browser’s address bar.",
    "Open Permissions / Site settings and allow Camera.",
    "Come back here and tap “Enable camera & try again”.",
  ];
  if (gate.name === "NotReadableError" || gate.name === "AbortError") {
    return {
      title: "Your camera is busy",
      body: "Another app is using the camera. Close any open camera or video-call apps, then try again.",
    };
  }
  if (gate.name === "NotFoundError" || gate.name === "OverconstrainedError") {
    return {
      title: "No camera found",
      body: "We couldn’t find a usable camera on this device. A front camera is needed to find your photos.",
    };
  }
  // denied / NotAllowedError / SecurityError / timeout (prompt likely suppressed)
  return {
    title: "Camera access needed",
    body:
      gate.reason === "timeout"
        ? "Your camera didn’t respond — the permission prompt may be blocked for this site."
        : "Finding your photos needs camera access, and it’s blocked right now.",
    steps: enableSteps,
  };
}

/* ── chrome + bits ──────────────────────────────────────────────────────── */

function Shell({ guestName, children }: { guestName?: string; children: React.ReactNode }) {
  const { theme: t, event } = useEventTheme();
  const studioLogo = event.include_company_branding ? event.company_logo : undefined;
  return (
    <div className="relative isolate flex min-h-[100dvh] flex-col" style={{ background: t.bg, fontFamily: t.font }}>
      <AmbientBackdrop a={t.cover[0]} b={t.cover[1]} />
      <div className="flex items-center justify-between px-5 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={studioLogo || "/vyavasth-icon.svg"} alt="" className="h-7 w-7 rounded object-contain" />
        {guestName && (
          <span className="inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{ background: t.card, border: `1px solid ${t.border}` }}>
            <span className="flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold text-white" style={{ background: t.brand }}>
              {(guestName[0] ?? "·").toUpperCase()}
            </span>
            <span className="text-[12px] font-bold" style={{ color: t.text }}>{guestName.split(" ")[0]}</span>
          </span>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">{children}</div>
    </div>
  );
}

/**
 * Permission pop-up shown over the camera screen when the live camera can't
 * start. It used to have no dismiss and no bypass, on the reasoning that camera
 * access was strictly required — which stranded exactly the Guests least able
 * to do anything about it: a WhatsApp in-app browser that cannot reach
 * getUserMedia at all, or an Android that suppresses the permission prompt.
 *
 * Fixing the camera is still the first thing offered (it is the only way to get
 * their own photos), but `secondary` is always there underneath it, so the
 * gallery is never more than one tap away.
 */
function PermissionGate({
  gate,
  onRetry,
  secondary,
}: {
  gate: Exclude<CamGate, null>;
  onRetry: () => void;
  /** The parent's way out, unchanged — see `ScanFlow`'s prop. */
  secondary: { label: string; onSelect: () => void; note?: string };
}) {
  const { theme: t } = useEventTheme();
  const [copied, setCopied] = useState(false);
  const unsupported = gate.kind === "unsupported";
  const { title, body, steps } = gateContent(gate);

  const copyLink = async () => {
    try {
      await navigator.clipboard?.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the user can still copy from the address bar */
    }
  };

  return (
    <div
      // `fixed`, not `absolute`: this is pinned to the shell, which is
      // `min-h-[100dvh]` and grows past the viewport on a short phone once the
      // steps list is showing — the pop-up would then sit below the fold, out
      // of sight of the Guest it is blocking.
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      style={{ background: "rgba(20,14,9,0.55)", backdropFilter: "blur(2px)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        // Three buttons under three numbered steps overflows a small phone;
        // the card scrolls inside itself rather than pushing them off-screen.
        className="fx-rise m-3 max-h-[calc(100dvh-1.5rem)] w-full max-w-[400px] overflow-y-auto rounded-3xl p-6"
        style={{ background: t.card, border: `1px solid ${t.border}`, boxShadow: t.shadow }}
      >
        <div
          className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full"
          style={{ background: t.errorSoft, color: t.error }}
        >
          {unsupported ? <IconBrowser size={30} /> : <IconCameraOff size={30} />}
        </div>
        <h2 className="text-center text-[19px] font-extrabold tracking-[-0.02em]" style={{ color: t.text }}>
          {title}
        </h2>
        <p className="mt-2 text-center text-[13.5px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
          {body}
        </p>
        {steps && (
          <ol className="mt-4 flex flex-col gap-2.5">
            {steps.map((s, i) => (
              <li key={i} className="flex items-start gap-2.5 text-[13px] font-semibold leading-[1.4]" style={{ color: t.text }}>
                <span
                  className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold"
                  style={{ background: t.accentWash, color: t.brand }}
                >
                  {i + 1}
                </span>
                {s}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-5 flex flex-col gap-2">
          {unsupported ? (
            <button
              type="button"
              onClick={copyLink}
              className="cta-shine flex w-full cursor-pointer items-center justify-center gap-2 rounded-full py-3.5 text-[14px] font-extrabold transition-transform active:scale-[0.99]"
              style={{ background: t.brand, color: t.onBrand }}
            >
              <IconCopy size={16} /> {copied ? "Link copied!" : "Copy link"}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRetry}
              className="cta-shine flex w-full cursor-pointer items-center justify-center gap-2 rounded-full py-3.5 text-[14px] font-extrabold transition-transform active:scale-[0.99]"
              style={{ background: t.brand, color: t.onBrand }}
            >
              <IconScanFace size={16} /> Enable camera &amp; try again
            </button>
          )}
          <button
            type="button"
            onClick={onRetry}
            className="w-full cursor-pointer py-2 text-center text-[12.5px] font-bold"
            style={{ color: t.muted }}
          >
            {unsupported ? "I’ve switched browsers — try again" : "Try again"}
          </button>
          {/* The bypass this pop-up deliberately lacked. A Guest who cannot
              grant camera access here (in-app browser, suppressed prompt,
              borrowed phone) still gets into the gallery. */}
          <button
            type="button"
            onClick={secondary.onSelect}
            className="w-full cursor-pointer py-2.5 text-center text-[12.5px] font-bold"
            style={{ color: t.faint }}
          >
            {secondary.label}
          </button>
        </div>
      </div>
    </div>
  );
}

function Brackets() {
  const { theme: t } = useEventTheme();
  const base: React.CSSProperties = { position: "absolute", width: 26, height: 26, borderColor: t.brand, borderStyle: "solid", borderWidth: 0 };
  const m = 14;
  return (
    <>
      <span style={{ ...base, top: m, left: m, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 8 }} />
      <span style={{ ...base, top: m, right: m, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 8 }} />
      <span style={{ ...base, bottom: m, left: m, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 8 }} />
      <span style={{ ...base, bottom: m, right: m, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 8 }} />
    </>
  );
}

function Checkbox({ checked }: { checked: boolean }) {
  const { theme: t } = useEventTheme();
  return (
    <span
      className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
      style={{ background: checked ? t.brand : "transparent", border: `1.5px solid ${checked ? t.brand : t.border}`, color: t.onBrand }}
    >
      {checked && <IconCheck size={12} weight="bold" />}
    </span>
  );
}

