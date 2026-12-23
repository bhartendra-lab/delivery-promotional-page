"use client";

import { useEventTheme } from "../EventThemeContext";
import { GalleryCoverLanding } from "../GalleryCoverLanding";
import { useIsDesktop } from "./LoungeGallery";
import { effectiveLang } from "@/lib/guest-language";
import { setDeviceLang, useDeviceLang } from "@/lib/guest-language-store";

/**
 * Pre-auth welcome — the first thing an unauthenticated guest sees. Skipped
 * entirely for a guest with a valid stored token (see `EventFlow`).
 *
 * The page itself is `GalleryCoverLanding`: the cover, full bleed, with the
 * language switch and one button over it. The studio's cover preview
 * (`CoverPositionModal`) renders that same component, so what the studio
 * framed is what the guest opens.
 *
 * THE LANGUAGE SWITCH: English or Hindi, chosen before signing in, kept in this
 * browser and sent with the sign-in so it is saved on the guest
 * (lib/guest-language.ts). The page's own words follow it at once.
 */
export function WelcomeScreen({ onContinue }: { onContinue: () => void }) {
  const { theme, event } = useEventTheme();
  const isDesktop = useIsDesktop();
  const lang = effectiveLang(null, useDeviceLang());
  return (
    <GalleryCoverLanding
      event={event}
      theme={theme}
      lang={lang}
      layout={isDesktop ? "desktop" : "mobile"}
      onLangChange={setDeviceLang}
      onContinue={onContinue}
    />
  );
}
