"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { acceptStudioTerms } from "@/lib/api";
import { LEGAL_PATHS, STUDIO_TERMS_REQUIRED_EVENT, SUPPORT_EMAIL, type StudioTermsState } from "@/lib/legal";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { IconWarningCircle } from "@/components/ui/icons";

/**
 * The Studio Terms notice for every studio user who has not accepted the
 * current version (owners, admins and team members alike), from their next
 * page load after deploy, and whenever an API call answers 403
 * STUDIO_TERMS_REQUIRED (lib/api.ts fires STUDIO_TERMS_REQUIRED_EVENT).
 *
 * Blocking: no close button, Escape and the backdrop do nothing. Two ways
 * past it: accept, or "download your galleries" (the sentence the notice
 * already carries), which keeps it as a banner for this tab so the Studio
 * can download. Writes are refused by the backend gate either way, and the
 * first refused write brings the blocking notice back.
 *
 * The billing and plan pages (which hold Delete account) always show it as a
 * dismissible banner: downloads, billing and account deletion must stay
 * usable without accepting.
 *
 * The copy is reviewed and tied to studio-v1.0: change it only with a new version.
 */

const BANNER_ONLY_PATHS = [/^\/dashboard\/settings\/billing(\/|$)/, /^\/dashboard\/settings\/plan(\/|$)/];
const DEFER_KEY = "vyavasth:studio-terms-deferred";

function readDeferred(): boolean {
  try {
    return window.sessionStorage.getItem(DEFER_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDeferred(on: boolean) {
  try {
    if (on) window.sessionStorage.setItem(DEFER_KEY, "1");
    else window.sessionStorage.removeItem(DEFER_KEY);
  } catch {
    /* private mode: the banner simply comes back as a modal on reload */
  }
}

export function StudioTermsGate({
  state,
  onAccepted,
}: {
  state: StudioTermsState | null;
  onAccepted: (state: StudioTermsState) => void;
}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [deferred, setDeferred] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(false);
  // A 403 from the gate when the load said nothing (an older cached state).
  const [forced, setForced] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the per-tab choice once on mount
    setDeferred(readDeferred());
    function onRequired() {
      writeDeferred(false);
      setDeferred(false);
      setBannerHidden(false);
      setForced(true);
    }
    window.addEventListener(STUDIO_TERMS_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(STUDIO_TERMS_REQUIRED_EVENT, onRequired);
  }, []);

  const needs = forced || state?.needs_acceptance === true;
  if (!needs) return null;

  const acceptsForCompanyUser = state?.accepts_for_company ?? false;
  const bannerOnly = BANNER_ONLY_PATHS.some((re) => re.test(pathname));
  const asBanner = bannerOnly || deferred;

  function done(next: StudioTermsState) {
    writeDeferred(false);
    setForced(false);
    setDeferred(false);
    onAccepted(next);
  }

  if (asBanner) {
    if (bannerHidden && bannerOnly && !deferred) return null;
    return (
      <StudioTermsBanner
        onReview={() => {
          writeDeferred(false);
          setDeferred(false);
          setBannerHidden(false);
          if (bannerOnly) setForced(true);
          if (bannerOnly) router.push("/dashboard");
        }}
        onDismiss={bannerOnly && !deferred ? () => setBannerHidden(true) : undefined}
      />
    );
  }

  return (
    <StudioTermsModal
      acceptsForCompany={acceptsForCompanyUser}
      onAccepted={done}
      onDownloadInstead={() => {
        writeDeferred(true);
        setDeferred(true);
        setForced(false);
        if (!pathname.startsWith("/dashboard/events")) router.push("/dashboard/events");
      }}
    />
  );
}

function StudioTermsBanner({ onReview, onDismiss }: { onReview: () => void; onDismiss?: () => void }) {
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-(--layer-dialog) mx-auto flex max-w-2xl flex-wrap items-center gap-3 rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-4 py-3 shadow-modal sm:inset-x-6"
    >
      <IconWarningCircle className="h-5 w-5 shrink-0 text-[var(--color-brand-terracotta)]" />
      <p className="min-w-0 flex-1 text-sm text-[var(--color-brand-body)]">
        <strong className="font-semibold text-[var(--color-brand-ink)]">We&apos;ve updated our Studio Terms.</strong> Accept them to keep
        creating and uploading.
      </p>
      <div className="flex items-center gap-2">
        <Button size="sm" onClick={onReview}>
          Review and accept
        </Button>
        {onDismiss && (
          <Button size="sm" variant="secondary" onClick={onDismiss}>
            Not now
          </Button>
        )}
      </div>
    </div>
  );
}

function StudioTermsModal({
  acceptsForCompany,
  onAccepted,
  onDownloadInstead,
}: {
  acceptsForCompany: boolean;
  onAccepted: (state: StudioTermsState) => void;
  onDownloadInstead: () => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setSaving(true);
    setError(null);
    try {
      const res = await acceptStudioTerms();
      onAccepted(res.studio_terms);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      closable={false}
      dismissOnBackdrop={false}
      onClose={() => {}}
      title="We've updated our Studio Terms"
      size="md"
      footer={
        <div className="space-y-3">
          <Button size="touch" className="w-full" disabled={!ticked || saving} onClick={accept}>
            {saving ? "Saving…" : "Accept and continue"}
          </Button>
          <p className="text-center text-xs leading-relaxed text-[var(--color-brand-muted)]">
            Don&apos;t agree? You can still{" "}
            <button
              type="button"
              onClick={onDownloadInstead}
              className="brand-focus rounded font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2"
            >
              download your galleries
            </button>
            . Contact{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2">
              {SUPPORT_EMAIL}
            </a>{" "}
            for help or a refund of any unused paid period.
          </p>
        </div>
      }
    >
      <div className="space-y-4 text-sm leading-relaxed text-[var(--color-brand-body)]">
        <p>
          To keep using Vyavasth, please review and accept our new Studio Terms of Service and Data Processing Agreement. In short:
        </p>
        <ul className="list-disc space-y-2 pl-5">
          <li>Your photos stay yours. We store and process them only to run Vyavasth for you.</li>
          <li>You are responsible for your clients&apos; and guests&apos; consent and for how you share galleries.</li>
          <li>
            Photos are stored with cloud providers in India and abroad (United States). Vyavasth is not a backup: always keep your own
            originals.
          </li>
          <li>
            Event galleries are deleted after their validity ends (90 days unless extended). Storage plan galleries are deleted 7 days after
            suspension or archiving. Deletion is permanent.
          </li>
          <li>
            One event is for one client and one occasion. You can&apos;t rename or reuse an event, or change its cover, to serve another
            client: create a new event instead.
          </li>
          <li>Our liability is limited as set out in the Terms.</li>
        </ul>
        <p>
          <a
            href={LEGAL_PATHS.studioTerms}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2"
          >
            Read the full Terms
          </a>
        </p>

        <label className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-3 py-3">
          <input
            type="checkbox"
            checked={ticked}
            onChange={(e) => setTicked(e.target.checked)}
            className="brand-focus mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-[var(--color-brand-terracotta)]"
          />
          <span>
            <span className="text-[var(--color-brand-ink)]">
              {acceptsForCompany
                ? "I have read and agree to the updated Terms on behalf of my studio."
                : "I have read and agree to the updated Terms."}
            </span>
            {!acceptsForCompany && (
              <span className="mt-1 block text-xs text-[var(--color-brand-muted)]">
                Your studio&apos;s owner will also be asked to accept them on behalf of the studio.
              </span>
            )}
          </span>
        </label>

        {error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-[var(--color-brand-danger)]">
            <IconWarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </Modal>
  );
}
