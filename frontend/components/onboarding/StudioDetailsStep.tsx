"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ApiError, apiErrorCode, attachReferral, requestWhatsappOtp, resolveReferral, saveStudioDetails } from "@/lib/api";
import { markNoOffers } from "@/lib/auth";
import type { StudioDetailsInput } from "@/lib/api";
import type { Company } from "@/lib/types";
import { stateForCity } from "@/lib/city-state";
import { gstStateOptions } from "@/lib/gst-state-codes";
import { normalizeReferralCode } from "@/lib/referral";
import { clearStoredReferral, getStoredReferral } from "@/lib/referral-storage";
import { IconWarningCircle, IconWhatsApp } from "@/components/ui/icons";
import { INDIAN_CITIES } from "@/lib/indian-cities";
import {
  aboutPayload,
  ACQUISITION_OPTIONS,
  CITY_MAX,
  OTHER_MAX,
  sourceBringsReferralCode,
  validateStudioAbout,
  type AcquisitionSource,
} from "@/lib/studio-about";
import { Button } from "@/components/ui/Button";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { phoneFieldValue } from "@/lib/phone";
import { missingStudioDetails, STUDIO_DETAILS_MESSAGES, type StudioDetailsField } from "@/lib/studio-details-check";

/**
 * The optional Referral code, attached when the step is submitted (lib/referral.ts
 * keeps a code from a referral link until now). It never blocks onboarding: a
 * refused code shows the server's sentence under the field, and submitting
 * again with the same code goes on without it.
 */
type ReferralField = {
  code: string;
  /** The inviting studio's name when the code came from a link and resolved: shown as a chip. */
  invitedBy: string | null;
  source: "link" | "manual";
  /** Attached (or the studio already had a referral): nothing more to send. */
  done: boolean;
  /** The code that was refused, so the next submit goes on without it. */
  refused: string | null;
  error: string | null;
};

/**
 * The one onboarding step. Studio name and city are required (the city fills
 * the place of supply, so checkout never asks); the state is asked only when
 * the city is one we cannot place. How they heard about us is optional, and
 * the Referral code shows only when it is relevant (a referral link, the
 * "Referred by a studio" answer, or a tap on "Have a referral code?").
 *
 * `needsNumber`: the Studio signed up by email or Google, so its WhatsApp
 * number is required here too: the step sends the code (onSent) and the next
 * step verifies it with these answers. Signed up by WhatsApp, the number is
 * already proven and the step saves straight away (onSaved).
 */
export function StudioDetailsStep({
  needsNumber,
  initial,
  onSent,
  onSaved,
}: {
  needsNumber: boolean;
  /** Answers to start from (coming back from the code step). */
  initial?: { details: StudioDetailsInput; phone: string } | null;
  /** termsRequired: the server says the OTP screen must show the Studio Terms box. */
  onSent: (details: StudioDetailsInput, whatsappNumber: string, termsRequired: boolean) => void;
  onSaved: (company: Company) => void;
}) {
  const [studioName, setStudioName] = useState(initial?.details.studioName ?? "");
  const [phone, setPhone] = useState(() => phoneFieldValue(initial?.phone));
  const phoneFieldId = useId();
  const [city, setCity] = useState(initial?.details.city ?? "");
  const [stateCode, setStateCode] = useState(initial?.details.stateCode ?? "");
  const [stateAsked, setStateAsked] = useState(Boolean(initial?.details.stateCode));
  const [referralOpen, setReferralOpen] = useState(false);
  const [source, setSource] = useState<AcquisitionSource | "">((initial?.details.acquisitionSource as AcquisitionSource | "") ?? "");
  const [sourceOther, setSourceOther] = useState(initial?.details.acquisitionSourceOther ?? "");
  const [aboutErrors, setAboutErrors] = useState<{ city?: string; source?: string; other?: string }>({});
  // The required fields still empty when the button was last tapped, each cleared as it changes.
  const [missing, setMissing] = useState<StudioDetailsField[]>([]);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const cityRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef<HTMLSelectElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const cityListId = useId();
  const referralInputRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [referral, setReferral] = useState<ReferralField>({
    code: "",
    invitedBy: null,
    source: "manual",
    done: false,
    refused: null,
    error: null,
  });

  // Prefill from a referral link, and name the inviting studio when the code is real.
  useEffect(() => {
    const stored = getStoredReferral();
    if (!stored) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount; reading it in the initializer would mismatch the server render
    setReferral((r) => ({ ...r, code: stored.code, source: "link" }));
    resolveReferral(stored.code)
      .then((res) => {
        if (!cancelled && res.valid) setReferral((r) => (r.code === stored.code ? { ...r, invitedBy: res.studio_name ?? stored.code } : r));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // A typed city we cannot place asks for its state, on this same step.
  const cityState = stateForCity(city);
  const needsState = stateAsked || (city.trim().length > 2 && !cityState);
  const missingMessage = (field: StudioDetailsField) => (missing.includes(field) ? STUDIO_DETAILS_MESSAGES[field] : undefined);
  const nameError = missingMessage("studioName");
  const phoneError = missingMessage("phone");
  const cityError = missingMessage("city") ?? aboutErrors.city;
  const stateError = missingMessage("state");
  const clearMissing = (...fields: StudioDetailsField[]) => setMissing((m) => m.filter((f) => !fields.includes(f)));
  const showReferral = referralOpen || referral.source === "link" || sourceBringsReferralCode(source) || !!referral.code;

  /** The "Referred by a studio" answer brings the optional Referral code into focus, after it has had a moment to appear. */
  function chooseSource(next: AcquisitionSource | "") {
    setSource(next);
    setAboutErrors((e) => ({ ...e, source: undefined, other: undefined }));
    if (sourceBringsReferralCode(next)) setTimeout(() => referralInputRef.current?.focus(), 0);
  }

  /** Attaches the Referral code if there is one to attach. False only when it was refused just now. */
  async function attachReferralCode(): Promise<boolean> {
    const code = normalizeReferralCode(referral.code);
    if (referral.done || !code || code === referral.refused) return true;
    try {
      await attachReferral({ code, source: referral.source });
      clearStoredReferral();
      // A referred studio is not offered the free first event, on this
      // dashboard or on the website, in this browser from now on.
      markNoOffers();
      setReferral((r) => ({ ...r, done: true, error: null }));
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // The studio already has a referral: first attach wins.
        clearStoredReferral();
        markNoOffers();
        setReferral((r) => ({ ...r, done: true, error: null }));
        return true;
      }
      const message = err instanceof Error ? err.message : "This referral code could not be added.";
      setReferral((r) => ({ ...r, invitedBy: null, refused: code, error: `${message} Change it, or continue without it.` }));
      return false;
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    const stillMissing = missingStudioDetails({ studioName, needsNumber, phone, city, stateRequired: needsState && !cityState, stateCode });
    const problems = validateStudioAbout({ city, acquisitionSource: source, acquisitionSourceOther: sourceOther });
    setMissing(stillMissing);
    setAboutErrors(problems);
    if (stillMissing.length > 0) {
      const fields = { studioName: nameRef, phone: phoneRef, city: cityRef, state: stateRef };
      fields[stillMissing[0]].current?.focus();
      return;
    }
    if (problems.city || problems.source || problems.other) {
      (problems.city ? cityRef : otherRef).current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    const details: StudioDetailsInput = {
      studioName: studioName.trim(),
      ...aboutPayload({ city, acquisitionSource: source, acquisitionSourceOther: sourceOther }),
      stateCode: needsState ? stateCode : undefined,
    };
    try {
      if (!(await attachReferralCode())) return;
      if (needsNumber) {
        const sent = await requestWhatsappOtp({ whatsappNumber: phone });
        // An API without the flag: show the box (every sign-up must accept).
        onSent(details, phone, sent?.terms_required !== false);
      } else {
        const res = await saveStudioDetails(details);
        onSaved(res.company);
      }
    } catch (err) {
      if (apiErrorCode(err) === "STATE_REQUIRED") setStateAsked(true);
      setError(err instanceof Error ? err.message : "Couldn't save your studio. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="space-y-1.5">
        <h2 className="text-2xl font-bold text-[var(--color-brand-ink)]">Set up your photography studio</h2>
        <p className="text-sm text-[var(--color-brand-muted)]">
          {needsNumber
            ? "Your studio name, city and WhatsApp number."
            : "Two details and you are in."}
        </p>
      </div>

      <form onSubmit={submit} noValidate className="mt-7 space-y-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            Studio name
            <span aria-hidden="true" className="ml-0.5 text-[var(--color-brand-danger)]">*</span>
          </span>
          <input
            ref={nameRef}
            type="text"
            value={studioName}
            onChange={(e) => {
              setStudioName(e.target.value);
              clearMissing("studioName");
            }}
            required
            placeholder="e.g. Radiant Studios"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? "studio-name-error" : undefined}
            className="brand-focus h-11 w-full rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)]/70 aria-[invalid=true]:border-[var(--color-brand-danger)]"
          />
          {nameError && (
            <p id="studio-name-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
              {nameError}
            </p>
          )}
        </label>

        {needsNumber && (
        <div>
          <label htmlFor={phoneFieldId} className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            WhatsApp number
            <span aria-hidden="true" className="ml-0.5 text-[var(--color-brand-danger)]">*</span>
          </label>
          <PhoneInput
            id={phoneFieldId}
            inputRef={phoneRef}
            value={phone}
            onChange={(next) => {
              setPhone(next);
              clearMissing("phone");
            }}
            required
            invalid={Boolean(phoneError)}
            aria-describedby={phoneError ? "studio-phone-error studio-phone-help" : "studio-phone-help"}
            className="[&>div:first-child]:h-11"
          />
          {phoneError && (
            <p id="studio-phone-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
              {phoneError}
            </p>
          )}
          <p id="studio-phone-help" className="type-meta mt-1.5">
            Delivery notifications and client replies go to this number.
          </p>
        </div>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            City
            <span aria-hidden="true" className="ml-0.5 text-[var(--color-brand-danger)]">*</span>
          </span>
          <input
            ref={cityRef}
            type="text"
            value={city}
            onChange={(e) => {
              setCity(e.target.value.slice(0, CITY_MAX));
              setAboutErrors((x) => ({ ...x, city: undefined }));
              // The state question depends on the city, so its message goes too.
              clearMissing("city", "state");
            }}
            list={cityListId}
            autoComplete="address-level2"
            placeholder="e.g. Bhopal"
            aria-invalid={cityError ? true : undefined}
            aria-describedby={cityError ? "studio-city-error" : undefined}
            className="brand-focus h-11 w-full rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)]/70 aria-[invalid=true]:border-[var(--color-brand-danger)]"
          />
          {/* Suggestions only: any text is accepted, for a town not on the list. */}
          <datalist id={cityListId}>
            {INDIAN_CITIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          {cityError && (
            <p id="studio-city-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
              {cityError}
            </p>
          )}
        </label>

        {needsState && (
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              State
              <span aria-hidden="true" className="ml-0.5 text-[var(--color-brand-danger)]">*</span>
            </span>
            <select
              ref={stateRef}
              value={stateCode}
              onChange={(e) => {
                setStateCode(e.target.value);
                clearMissing("state");
              }}
              required
              aria-invalid={stateError ? true : undefined}
              aria-describedby={stateError ? "studio-state-error" : undefined}
              className="brand-focus h-11 w-full cursor-pointer rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 text-sm text-[var(--color-brand-ink)] outline-none aria-[invalid=true]:border-[var(--color-brand-danger)]"
            >
              <option value="">Choose your state</option>
              {gstStateOptions(stateCode).map((st) => (
                <option key={st.code} value={st.code}>
                  {st.name}
                </option>
              ))}
            </select>
            {stateError && (
              <p id="studio-state-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
                {stateError}
              </p>
            )}
            <p className="mt-1.5 text-xs text-[var(--color-brand-muted)]">So your invoices carry the right GST.</p>
          </label>
        )}

        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            How did you hear about us <span className="normal-case tracking-normal">(optional)</span>
          </span>
          <select
            value={source}
            onChange={(e) => chooseSource(e.target.value as AcquisitionSource | "")}
            aria-invalid={aboutErrors.source ? true : undefined}
            aria-describedby={aboutErrors.source ? "studio-source-error" : undefined}
            className="brand-focus h-11 w-full cursor-pointer rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 text-sm text-[var(--color-brand-ink)] outline-none"
          >
            <option value="">Choose one</option>
            {ACQUISITION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {aboutErrors.source && (
            <p id="studio-source-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
              {aboutErrors.source}
            </p>
          )}
        </label>

        {source === "other" && (
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Tell us in a few words
            </span>
            <input
              ref={otherRef}
              type="text"
              value={sourceOther}
              onChange={(e) => {
                setSourceOther(e.target.value.slice(0, OTHER_MAX));
                setAboutErrors((x) => ({ ...x, other: undefined }));
              }}
              autoComplete="off"
              aria-invalid={aboutErrors.other ? true : undefined}
              aria-describedby={aboutErrors.other ? "studio-other-error" : undefined}
              className="brand-focus h-11 w-full rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 text-sm text-[var(--color-brand-ink)] outline-none"
            />
            {aboutErrors.other && (
              <p id="studio-other-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
                {aboutErrors.other}
              </p>
            )}
          </label>
        )}

        {!referral.done && !showReferral && (
          <button
            type="button"
            onClick={() => {
              setReferralOpen(true);
              setTimeout(() => referralInputRef.current?.focus(), 0);
            }}
            className="brand-focus rounded-sm text-xs font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
          >
            Have a referral code?
          </button>
        )}

        {!referral.done && showReferral && (
          <div>
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Referral code <span className="normal-case tracking-normal">(optional)</span>
            </span>
            {referral.invitedBy ? (
              <div className="flex h-11 items-center justify-between gap-3 rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-terracotta-soft)] px-3">
                <span className="truncate text-sm font-semibold text-[var(--color-brand-ink)]">
                  Referred by {referral.invitedBy}
                </span>
                <button
                  type="button"
                  onClick={() => setReferral((r) => ({ ...r, invitedBy: null, source: "manual" }))}
                  className="brand-focus shrink-0 rounded-sm text-xs font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2 hover:text-[var(--color-brand-terracotta-deep)]"
                >
                  Change
                </button>
              </div>
            ) : (
              <input
                ref={referralInputRef}
                type="text"
                value={referral.code}
                onChange={(e) =>
                  setReferral((r) => ({ ...r, code: e.target.value.toUpperCase().slice(0, 24), source: "manual", error: null }))
                }
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="If another studio invited you"
                aria-invalid={referral.error ? true : undefined}
                aria-describedby={referral.error ? "referral-code-error" : undefined}
                className="brand-focus h-11 w-full rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-bg)] px-3 font-mono text-sm tracking-[0.08em] text-[var(--color-brand-ink)] outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-[var(--color-brand-muted)]/70"
              />
            )}
            {referral.error && (
              <p id="referral-code-error" className="mt-1.5 text-xs text-[var(--color-brand-danger)]">
                {referral.error}
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-3 py-2.5 text-sm text-[var(--color-brand-danger)]"
          >
            <IconWarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}

        <Button size="lg"
          type="submit"
          disabled={submitting}
          className="w-full"
        >
          {needsNumber ? (
            <>
              <IconWhatsApp size={16} />
              {submitting ? "Sending code on WhatsApp…" : "Send code on WhatsApp"}
            </>
          ) : submitting ? (
            "Saving…"
          ) : (
            "Continue"
          )}
        </Button>
      </form>

      {/* Wedding guests reach this step too: the same quiet line as the login page. */}
      <p className="mt-4 text-balance text-center text-[13px] leading-relaxed text-[var(--color-brand-muted)]">
        Wedding guest? Open your photographer&apos;s link.
      </p>
    </>
  );
}
