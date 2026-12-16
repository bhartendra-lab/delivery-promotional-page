"use client";

import { useMemo, type CSSProperties } from "react";
import { normalizePos } from "@/lib/cover-position";
import { normalizeDeliveryPreferences } from "@/lib/delivery-preferences";
import { GUEST_LANGS, WELCOME_COPY, type GuestLang } from "@/lib/guest-language";
import type { ClientTheme } from "@/lib/client-theme";
import type { DeliveryLandingPageData } from "@/lib/types";
import { IconGlobe, IconImages } from "@/components/ui/icons";
import { HeroSubtitle } from "./screens/lounge/HeroSubtitle";
import { eventTitleStyle } from "./screens/lounge/eventTitleStyle";

/**
 * The gallery's opening page: the cover, full bleed, with the event's name and
 * line over it, a language switch at the top and one button at the bottom.
 * Nothing else. It used to sit on a white band with a photo count and a strip
 * of teaser photos, which made the page look nothing like the cover the studio
 * framed.
 *
 * ONE COMPONENT, TWO PLACES. The guest's `WelcomeScreen` renders it live, and
 * the studio's `CoverPositionModal` renders the very same component, static and
 * scaled, inside its Desktop and Phone frames. So what the studio sees while
 * picking a cover is this page, not a sketch of it, and the two cannot drift.
 * Everything that sizes off the screen uses container units (`cqw`) against
 * this component's own box, which is the viewport on the live page and the
 * frame in the preview.
 *
 * READABILITY on any cover comes from two scrims, not from the theme's diagonal
 * `heroScrim`: a deep, eased fade up from the bottom under the text and button,
 * and a short, light one down from the top under the language switch. The
 * fades use many stops on an ease-out curve, so there is no visible band where
 * a two-stop gradient would end. The button carries its own hairline ring and
 * drop shadow, so a cover in nearly the brand colour still shows its edge.
 */
export function GalleryCoverLanding({
  event,
  theme: t,
  lang,
  layout,
  onLangChange,
  onContinue,
  preview = false,
}: {
  event: DeliveryLandingPageData;
  theme: ClientTheme;
  lang: GuestLang;
  /** Phone or desktop arrangement. The live page follows the viewport; each
   *  preview frame passes its own. */
  layout: "mobile" | "desktop";
  onLangChange?: (lang: GuestLang) => void;
  onContinue?: () => void;
  /** A still mockup inside the studio's preview: no motion, fills its parent. */
  preview?: boolean;
}) {
  const copy = WELCOME_COPY[lang];
  const desktop = layout === "desktop";
  const eventName = event.event_name || "this event";
  const studio = event.include_company_branding === true ? event.company_name : undefined;
  const date = formatEventDate(event.event_date);
  const faceSearchOn = useMemo(
    () => normalizeDeliveryPreferences(event.delivery_preferences).face_search_enabled,
    [event.delivery_preferences],
  );

  const focal = normalizePos(event.background_position);
  const cover: CSSProperties = event.background_image
    ? { backgroundImage: `url(${event.background_image})`, backgroundSize: "cover", backgroundPosition: focal, transformOrigin: focal }
    : { backgroundImage: `linear-gradient(150deg, ${t.cover[0]}, ${t.cover[1]})` };

  // Gutters: the safe-area inset plus breathing room on a notched phone, a
  // plain margin elsewhere (env() is 0 there, including in the preview).
  const gutter = desktop ? 56 : 24;
  const pad: CSSProperties = {
    paddingLeft: `max(${gutter}px, calc(env(safe-area-inset-left) + 16px))`,
    paddingRight: `max(${gutter}px, calc(env(safe-area-inset-right) + 16px))`,
  };

  return (
    <div
      className="relative isolate flex flex-col overflow-hidden"
      style={{
        containerType: "inline-size",
        background: t.bg,
        fontFamily: t.font,
        ...(preview ? { height: "100%" } : { minHeight: "100dvh" }),
      }}
    >
      {/* cover */}
      <div aria-hidden className={`absolute inset-0 ${event.background_image && !preview ? "hero-kenburns" : ""}`} style={cover} />

      {/* top scrim, under the language switch */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0" style={{ height: desktop ? "22%" : "20%", minHeight: 96, background: TOP_SCRIM }} />
      {/* bottom scrim, under the title and the button */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: desktop ? "64%" : "72%", background: BOTTOM_SCRIM }} />

      <div
        className="relative flex justify-end"
        style={{ ...pad, paddingTop: desktop ? 32 : "max(16px, calc(env(safe-area-inset-top) + 12px))" }}
      >
        <LanguageSwitch t={t} lang={lang} label={copy.pickerLabel} onChange={onLangChange} animate={!preview} />
      </div>

      <div
        className={`relative mt-auto flex flex-col ${desktop ? "max-w-[640px]" : ""} ${preview ? "" : "fx-blur-in"}`}
        style={{ ...pad, paddingTop: 48, paddingBottom: desktop ? 56 : "max(28px, calc(env(safe-area-inset-bottom) + 20px))" }}
      >
        {studio && (
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/85" style={TEXT_SHADOW}>
            {copy.galleryBy(studio)}
          </span>
        )}
        <h1 className="mt-1.5 text-balance text-white" style={{ ...eventTitleStyle(layout, "cqw"), ...TEXT_SHADOW }}>
          {eventName}
        </h1>
        <div style={TEXT_SHADOW}>
          <HeroSubtitle event={event} date={date} size={layout} />
        </div>

        <button
          type="button"
          onClick={onContinue}
          tabIndex={preview ? -1 : undefined}
          className={`cta-shine flex h-14 cursor-pointer items-center justify-center gap-2 rounded-full px-9 text-[15.5px] font-extrabold transition-transform hover:-translate-y-0.5 active:scale-[0.99] ${desktop ? "mt-8 self-start" : "mt-7 w-full"}`}
          style={{
            background: t.brand,
            color: t.onBrand,
            // A white hairline and a deep shadow: the edge stays visible even
            // on a cover in nearly the brand colour.
            boxShadow: "0 0 0 1px rgba(255,255,255,0.22), 0 12px 32px -10px rgba(0,0,0,0.65)",
            minWidth: desktop ? 300 : undefined,
          }}
        >
          <IconImages size={18} /> {faceSearchOn ? copy.findMyPhotos : copy.viewPhotos}
        </button>
      </div>
    </div>
  );
}

/** English | हिन्दी on frosted glass, with a white thumb that slides to the choice. */
function LanguageSwitch({
  t,
  lang,
  label,
  onChange,
  animate,
}: {
  t: ClientTheme;
  lang: GuestLang;
  label: string;
  onChange?: (lang: GuestLang) => void;
  animate: boolean;
}) {
  const index = GUEST_LANGS.findIndex((l) => l.code === lang);
  return (
    <div
      className={`flex items-center rounded-full p-1 backdrop-blur-md ${animate ? "fx-rise" : ""}`}
      style={{ background: "rgba(20,16,14,0.32)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.22), 0 4px 16px -6px rgba(0,0,0,0.4)" }}
    >
      <span aria-hidden className="ml-2 mr-1 flex shrink-0 text-white/85"><IconGlobe size={15} /></span>
      <div role="radiogroup" aria-label={`${label} / Language`} className="relative flex">
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 w-1/2 rounded-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ transform: `translateX(${index * 100}%)`, background: "rgba(255,255,255,0.96)", boxShadow: "0 1px 4px rgba(0,0,0,0.18)" }}
        />
        {GUEST_LANGS.map((l) => {
          const on = l.code === lang;
          return (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={on}
              lang={l.code}
              onClick={() => onChange?.(l.code)}
              className="relative z-10 min-w-[76px] cursor-pointer rounded-full px-3.5 py-2 text-[13px] leading-none transition-colors"
              style={{ color: on ? t.text : "rgba(255,255,255,0.92)", fontWeight: on ? 800 : 600 }}
            >
              {l.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Ease-out fades: many stops so the scrim has no visible edge. */
const BOTTOM_SCRIM =
  "linear-gradient(to top, rgba(0,0,0,0.80) 0%, rgba(0,0,0,0.72) 14%, rgba(0,0,0,0.58) 30%, rgba(0,0,0,0.40) 46%, rgba(0,0,0,0.22) 63%, rgba(0,0,0,0.09) 80%, rgba(0,0,0,0) 100%)";
const TOP_SCRIM =
  "linear-gradient(to bottom, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.30) 28%, rgba(0,0,0,0.14) 60%, rgba(0,0,0,0) 100%)";
/** A soft halo behind white type, for the odd bright spot the scrim misses. */
const TEXT_SHADOW: CSSProperties = { textShadow: "0 1px 12px rgba(0,0,0,0.35)" };

function formatEventDate(epoch?: number | null): string | null {
  if (epoch == null) return null;
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}
