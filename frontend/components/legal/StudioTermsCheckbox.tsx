"use client";

import { forwardRef } from "react";
import { LEGAL_PATHS, PRIVACY_POLICY_URL } from "@/lib/legal";

/**
 * The Studio Terms box on the sign-up WhatsApp OTP screens (onboarding and
 * WhatsApp-first login). Unticked by default. The wording is tied to
 * STUDIO_TERMS_VERSION ("studio-v1.0"): copy it exactly, and change the
 * version whenever it changes.
 *
 * The whole row is a ≥44px tap target; the two links stop the tap from
 * toggling the box, so opening the Terms never ticks it by accident.
 */
export const StudioTermsCheckbox = forwardRef<
  HTMLInputElement,
  { checked: boolean; onChange: (checked: boolean) => void; invalid?: boolean; id?: string }
>(function StudioTermsCheckbox({ checked, onChange, invalid = false, id = "studio-terms" }, ref) {
  const linkClass = "font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2";
  return (
    <div
      className={`mt-4 rounded-field border px-3 py-2 ${
        invalid ? "border-[var(--color-brand-danger)] bg-[var(--color-brand-danger-soft)]" : "border-[var(--color-brand-border)]"
      }`}
    >
      <label htmlFor={id} className="flex min-h-[44px] cursor-pointer items-start gap-3 py-1">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center -my-1.5 -ml-2.5">
          <input
            ref={ref}
            id={id}
            type="checkbox"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            aria-invalid={invalid || undefined}
            className="brand-focus h-5 w-5 cursor-pointer accent-[var(--color-brand-terracotta)]"
          />
        </span>
        <span className="text-[13px] leading-relaxed text-[var(--color-brand-body)]">
          I have read and agree to the{" "}
          <a href={LEGAL_PATHS.studioTerms} target="_blank" rel="noopener noreferrer" className={linkClass} onClick={(e) => e.stopPropagation()}>
            Vyavasth Studio Terms of Service and Data Processing Agreement (v1.0)
          </a>{" "}
          and the{" "}
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className={linkClass} onClick={(e) => e.stopPropagation()}>
            Privacy Policy
          </a>{" "}
          on behalf of my studio. I confirm that my studio owns, or has the right to use, the photos and videos it uploads, and that it will
          inform its clients and guests and get their consent where required, as the Terms describe.
        </span>
      </label>
    </div>
  );
});
