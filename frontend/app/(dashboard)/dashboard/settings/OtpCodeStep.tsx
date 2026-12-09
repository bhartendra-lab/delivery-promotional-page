"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiErrorCode } from "@/lib/api";
import { StudioTermsCheckbox } from "@/components/legal/StudioTermsCheckbox";
import { OtpCodeInput } from "@/components/onboarding/OtpCodeInput";
import { IconWarningCircle, IconArrowLeft } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";

const RESEND_SECONDS = 30;
const CODE_LEN = 6;

/**
 * The OTP-entry step shared by the business-email and WhatsApp-number verify
 * flows (Settings → Studio Identity) and the emailed-code sign-in on /login:
 * code input, auto-submit at CODE_LEN,
 * the error box, Verify, the resend countdown, and resend's 429/retryAfter
 * drift-safety. Step 1 — collecting the destination — stays owned by each
 * caller; it's genuinely different there (email input + "same as login
 * email" vs. the +91 PhoneField) and isn't folded in here.
 *
 * `destination` is always shown in full, never masked: the user just typed
 * it into the field directly above and needs to confirm it's right — a
 * differently-obscured redisplay of what they entered seconds ago adds a
 * recall burden with no real privacy benefit on the user's own screen.
 *
 * Each caller renders this behind its own step conditional (a distinct
 * component in a ternary, not toggled by a prop), so going back fully
 * unmounts it. A fresh "Send code" always mounts a clean instance — the
 * countdown, code, error and shake state all reset for free without either
 * caller having to remember to clear them by hand.
 */
export function OtpCodeStep({
  destination,
  onBack,
  onVerify,
  onResend,
  termsRequired = false,
}: {
  /** Shown as "Code sent to {destination}" — always in full, see above. */
  destination: string;
  onBack: () => void;
  /** Verify the code against the backend; throw (with a user-facing message) on failure.
   *  `termsAccepted` is the Studio Terms box (sign-up only; false when not shown). */
  onVerify: (code: string, opts: { termsAccepted: boolean }) => Promise<void>;
  /** WhatsApp sign-up: the Studio Terms are accepted on this screen (the box under the code). */
  termsRequired?: boolean;
  /** Request a fresh code. The caller already closes over its own explicit
   *  target (see the resend-target-mismatch fix in the request layer). */
  onResend: () => Promise<{ message: string }>;
}) {
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  // A wall-clock deadline, not a tick counter. Deriving secondsLeft from
  // `deadline - Date.now()` on every tick means a throttled/backgrounded tab
  // catches up instantly on the next tick instead of drifting — the old
  // per-tick setInterval-with-secondsLeft-in-deps version tore the interval
  // down and rebuilt it every second, turning it into a chain of timeouts
  // rather than a clock, and under-counted badly once the tab lost focus.
  const [deadline, setDeadline] = useState(() => Date.now() + RESEND_SECONDS * 1000);
  const [secondsLeft, setSecondsLeft] = useState(RESEND_SECONDS);
  const codeInputRef = useRef<HTMLInputElement>(null);
  // The terms box: shown when the caller says so, or when the server answers
  // TERMS_NOT_ACCEPTED (e.g. the code request's answer was never seen).
  const [showTerms, setShowTerms] = useState(termsRequired);
  const [termsTicked, setTermsTicked] = useState(false);
  const [termsInvalid, setTermsInvalid] = useState(false);
  const termsRef = useRef<HTMLInputElement>(null);
  const termsOk = !showTerms || termsTicked;
  // One check at a time. Auto-submit at 6 digits and a Verify tap (or an
  // autofill that fires twice) would otherwise send the same code twice; the
  // second loses the race and shows an error over a sign-in that worked.
  const verifying = useRef(false);

  useEffect(() => {
    function tick() {
      setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    }
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [deadline]);

  async function submitCode(value: string) {
    if (verifying.current) return;
    verifying.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await onVerify(value, { termsAccepted: showTerms && termsTicked });
    } catch (err) {
      // The code was right but the terms box was not ticked: the code stays,
      // the box gets the focus.
      if (apiErrorCode(err) === "TERMS_NOT_ACCEPTED") {
        setShowTerms(true);
        setTermsInvalid(true);
        setError(err instanceof Error ? err.message : "Please accept the Vyavasth Studio Terms to continue.");
        setTimeout(() => termsRef.current?.focus(), 0);
        return;
      }
      // A wrong code: only the code is cleared; a tick stays.
      setShake(true);
      setTimeout(() => setShake(false), 500);
      setCode("");
      codeInputRef.current?.focus();
      setError(err instanceof Error ? err.message : "Invalid code");
    } finally {
      verifying.current = false;
      setSubmitting(false);
    }
  }

  function onCodeChange(v: string) {
    setCode(v);
    // A full code auto-submits only once the terms box (when shown) is ticked.
    if (v.length === CODE_LEN && termsOk) void submitCode(v);
  }

  function onTermsChange(ticked: boolean) {
    setTermsTicked(ticked);
    if (ticked && termsInvalid) {
      setTermsInvalid(false);
      setError(null);
    }
  }

  async function resend() {
    setResending(true);
    setError(null);
    try {
      await onResend();
      setDeadline(Date.now() + RESEND_SECONDS * 1000);
      setCode("");
      codeInputRef.current?.focus();
    } catch (err) {
      // Drift-safety: if the server's own cooldown disagrees, resume the
      // countdown from its retryAfter rather than erroring outright.
      if (err instanceof ApiError && err.status === 429 && err.body && typeof err.body === "object" && "retryAfter" in err.body) {
        const retryAfter = Number((err.body as { retryAfter?: number }).retryAfter);
        setDeadline(Date.now() + (Number.isFinite(retryAfter) ? retryAfter : RESEND_SECONDS) * 1000);
      }
      setError(err instanceof Error ? err.message : "Couldn't resend the code.");
    } finally {
      setResending(false);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="brand-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-field text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-border)] hover:text-[var(--color-brand-ink)]"
        >
          <IconArrowLeft size={14} />
        </button>
        <p className="text-sm text-[var(--color-brand-muted)]">Code sent to <span className="break-all">{destination}</span></p>
      </div>

      <OtpCodeInput ref={codeInputRef} value={code} onChange={onCodeChange} shake={shake} autoFocus length={CODE_LEN} />

      {showTerms && <StudioTermsCheckbox ref={termsRef} checked={termsTicked} onChange={onTermsChange} invalid={termsInvalid} />}

      {error && (
        <p
          role="alert"
          aria-live="polite"
          className="mt-3 flex items-start gap-2 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-3 py-2.5 text-sm text-[var(--color-brand-danger)]"
        >
          <IconWarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      <Button size="touch"
        type="button"
        disabled={code.length !== CODE_LEN || !termsOk || submitting}
        onClick={() => submitCode(code)}
        className="mt-4 w-full"
      >
        {submitting ? "Verifying…" : "Verify"}
      </Button>

      <p className="mt-4 text-center text-xs text-[var(--color-brand-muted)]" aria-live="polite">
        {secondsLeft > 0 ? (
          <>Resend in 0:{String(secondsLeft).padStart(2, "0")}</>
        ) : (
          <button
            type="button"
            onClick={resend}
            disabled={resending}
            className="brand-focus font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline disabled:opacity-60"
          >
            {resending ? "Resending…" : "Resend OTP"}
          </button>
        )}
      </p>
    </div>
  );
}
