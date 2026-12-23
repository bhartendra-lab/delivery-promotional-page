"use client";

import { useEffect } from "react";
import { useEventTheme } from "../EventThemeContext";
import { usePolicy, type PolicyView } from "./PolicyContext";
import { IconX } from "@/components/ui/icons";
// SUPPORT_EMAIL and GRIEVANCE_EMAIL live side by side in lib/legal.ts (both support@vyavasth.in).
import { GRIEVANCE_EMAIL, GRIEVANCE_OFFICER } from "@/lib/legal";

const FULL_DOC: Record<PolicyView, { title: string; href: string; label: string }> = {
  terms: { title: "Terms", href: "https://vyavasth.in/terms", label: "Terms" },
  privacy: { title: "Privacy", href: "https://vyavasth.in/privacy-policy", label: "Privacy Policy" },
  cookies: { title: "Cookies", href: "https://vyavasth.in/cookie-policy", label: "Cookie Policy" },
};

/**
 * Theme-aware, in-SPA policy sheet. Shows the Guest-specific Terms / Privacy /
 * Cookies for the current gallery without the Guest ever leaving it. The named
 * party is the Studio (from gallery context), with Vyavasth disclosed as the
 * platform operator.
 */
export function PolicyOverlay() {
  const { theme: t, event } = useEventTheme();
  const { view, openPolicy, close } = usePolicy();

  // Escape closes the sheet; lock body scroll while open.
  useEffect(() => {
    if (!view) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [view, close]);

  if (!view) return null;

  const studio =
    event.include_company_branding && event.company_name ? event.company_name : "the Studio";
  const doc = FULL_DOC[view];
  const link = { color: t.brand, textDecoration: "underline", textUnderlineOffset: 2 } as const;

  return (
    <div
      className="fixed inset-0 z-[100] overflow-y-auto"
      style={{ background: t.bg, fontFamily: t.font }}
      role="dialog"
      aria-modal="true"
      aria-label={`${doc.title} — gallery policies`}
    >
      {/* Header */}
      <div
        className="sticky top-0 z-10 flex items-center justify-between px-5 py-4"
        style={{ background: t.bg, borderBottom: `1px solid ${t.border}` }}
      >
        <div className="flex items-center gap-1.5">
          {(["terms", "privacy", "cookies"] as PolicyView[]).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => openPolicy(v)}
              className="rounded-full px-3 py-1.5 text-[12.5px] font-extrabold transition-colors"
              style={
                v === view
                  ? { background: t.brand, color: t.onBrand }
                  : { background: "transparent", color: t.muted }
              }
            >
              {FULL_DOC[v].title}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="flex h-9 w-9 items-center justify-center rounded-full transition-colors"
          style={{ background: t.card, border: `1px solid ${t.border}`, color: t.text }}
        >
          <IconX size={16} />
        </button>
      </div>

      {/* Body */}
      <article className="mx-auto w-full max-w-[640px] px-6 py-8">
        {view === "terms" && <TermsDoc studio={studio} link={link} muted={t.muted} text={t.text} />}
        {view === "privacy" && <PrivacyDoc studio={studio} link={link} muted={t.muted} text={t.text} />}
        {view === "cookies" && <CookiesDoc link={link} muted={t.muted} text={t.text} />}

        <p className="mt-8 text-[13px] font-semibold" style={{ color: t.faint }}>
          This is a short summary for this gallery. Read the full{" "}
          <a href={doc.href} target="_blank" rel="noopener noreferrer" style={link}>
            {doc.label}
          </a>{" "}
          at vyavasth.in.
        </p>
      </article>
    </div>
  );
}

/* ── documents ──────────────────────────────────────────────────────────── */

type DocProps = { studio: string; link: React.CSSProperties; muted: string; text: string };

function H({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <h2 className="mb-2 mt-6 text-[18px] font-extrabold tracking-[-0.01em] first:mt-0" style={{ color }}>
      {children}
    </h2>
  );
}

function P({ children, color }: { children: React.ReactNode; color: string }) {
  return <p className="mb-3 text-[14px] font-semibold leading-[1.6]" style={{ color }}>{children}</p>;
}

function L({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <ul className="mb-3 list-disc space-y-1.5 pl-5 text-[14px] font-semibold leading-[1.6]" style={{ color }}>
      {children}
    </ul>
  );
}

function Grievance({ link }: { link: React.CSSProperties }) {
  return (
    <>
      Grievance Officer: {GRIEVANCE_OFFICER},{" "}
      <a href={`mailto:${GRIEVANCE_EMAIL}`} style={link}>
        {GRIEVANCE_EMAIL}
      </a>
      .
    </>
  );
}

/* The Terms and Privacy text below is reviewed wording: keep it exact, and
 * keep every sentence true against the code (selfie deleted after matching
 * depends on SELFIE_DELETE_AFTER_MATCH, on by default in the backend). */

function TermsDoc({ studio, link, muted, text }: DocProps) {
  const b = (s: string) => <strong style={{ color: text }}>{s}</strong>;
  return (
    <>
      <H color={text}>Gallery Terms</H>
      <P color={muted}>
        This gallery is published by {b(studio)}, who took these photos and decides who can see them. Vyavasth runs the platform for{" "}
        {studio}.
      </P>
      <P color={muted}>
        {b("Using the gallery.")} You may view and download photos for your personal use, as {studio} allows. Please do not publish or share
        other people&rsquo;s photos without their permission, and do not try to get into parts of the gallery you were not given access to.
      </P>
      <P color={muted}>
        {b("Face search is optional.")} You can browse without it. If you use it, you must be 18 or older. The Privacy tab explains what
        happens to your selfie.
      </P>
      <P color={muted}>
        {b("The photos.")} {studio} is responsible for the photos in this gallery. Questions or requests about a photo, including asking for
        one to be removed, go to {studio} first. You can also write to our Grievance Officer, below.
      </P>
      <P color={muted}>
        {b("How long it stays.")} The gallery stays online for the period {studio} has chosen or paid for. It can close, and its photos can be
        deleted, when that period ends, or earlier if {studio} removes it. Download what you want to keep.
      </P>
      <P color={muted}>
        {b("Complaints.")} <Grievance link={link} /> These terms are governed by the laws of India.
      </P>
    </>
  );
}

function PrivacyDoc({ studio, link, muted, text }: DocProps) {
  const b = (s: string) => <strong style={{ color: text }}>{s}</strong>;
  return (
    <>
      <H color={text}>Gallery Privacy</H>
      <P color={muted}>
        {b("Who is responsible.")} {studio} decides who can see this gallery and is responsible for its photos and guest list. Vyavasth runs
        the gallery and face search for {studio}. If you create an account in the Vyavasth app, Vyavasth is responsible for that account and
        the selfie you save to it.
      </P>
      <P color={muted}>{b("What we collect.")}</P>
      <L color={muted}>
        <li>Your WhatsApp number, if you sign in with a code sent on WhatsApp; or your name and email, if you sign in with Google.</li>
        <li>The name you give us.</li>
        <li>Your selfie and a face template made from it, if you use face search.</li>
        <li>What you do in the gallery: photos you like, download or add to collections.</li>
        <li>Technical data such as your IP address and browser, to keep the gallery secure and fix errors.</li>
      </L>
      <P color={muted}>
        {b("Face search (optional, 18+).")} Your selfie is used to make a face template that finds photos of you.{" "}
        {b("The selfie itself is deleted right after matching.")} The face template is kept until this gallery is deleted, or until you
        remove it. Where {studio} has turned on the face filter, faces in this gallery&rsquo;s photos are also grouped, so guests can filter
        the photos they can already see by person. Your face is never used for anything except finding photos in this gallery.
      </P>
      <P color={muted}>
        {b("Messages.")} We may send you WhatsApp messages about this gallery: sign-in codes, new photos, and a reminder before it closes. The
        event&rsquo;s main clients may also get a link to keep the gallery online for longer.
      </P>
      <P color={muted}>
        {b("How long we keep it.")} Until the gallery is deleted. For most galleries this is about a day after its validity ends; {studio} may
        delete it earlier. We keep records of consents and messages sent for as long as the law requires; they contain no photos or face
        data.
      </P>
      <P color={muted}>
        {b("Where it is stored.")} With our cloud providers, in India and abroad: Amazon Web Services (India), Cloudflare (global), Backblaze
        (United States), Meta&rsquo;s WhatsApp platform and Google sign-in. We never sell your data, and we never use this gallery for
        advertising.
      </P>
      <P color={muted}>{b("Your choices and rights.")}</P>
      <L color={muted}>
        <li>
          Remove your face data at any time with {b("Remove my face data")} in your gallery profile. Your selfie&rsquo;s face template and the
          list of photos matched to you are deleted within 24 hours.
        </li>
        <li>Ask us to access, correct or erase your personal data, or to withdraw a consent, by writing to the Grievance Officer.</li>
        <li>Ask {studio} about the photos themselves.</li>
        <li>If you are not satisfied, you may complain to the Data Protection Board of India once it is accepting complaints.</li>
      </L>
      <P color={muted}>
        {b("Contact.")} <Grievance link={link} /> We acknowledge within 24 hours and resolve within 15 days.
      </P>
    </>
  );
}

function CookiesDoc({ link, muted, text }: Omit<DocProps, "studio">) {
  return (
    <>
      <H color={text}>Gallery Cookies</H>
      <P color={muted}>
        <strong style={{ color: text }}>No advertising cookies on this gallery</strong> — no Facebook
        Pixel, no Google Ads. Your presence in this gallery is never used for ad targeting.
      </P>
      <P color={muted}>
        Vyavasth sets no first-party cookie here; your guest session is kept in your browser&rsquo;s
        local storage, not a cookie.
      </P>
      <P color={muted}>
        Cloudflare may set an edge identifier such as <code>__cf_bm</code> for infrastructure
        security. It is Cloudflare-controlled and not used by Vyavasth for analytics or advertising.
      </P>
      <H color={text}>Controlling cookies</H>
      <P color={muted}>
        You can view, block, or delete cookies and clear local storage from your browser settings.
        See the{" "}
        <a href="https://vyavasth.in/cookie-policy" target="_blank" rel="noopener noreferrer" style={link}>
          full Cookie Policy
        </a>
        .
      </P>
    </>
  );
}

