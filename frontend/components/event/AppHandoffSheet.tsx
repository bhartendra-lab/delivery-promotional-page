"use client";

import { useEffect, useRef, useState } from "react";
import { IconBrowser, IconCheck, IconCopy, IconWarningCircle } from "@/components/ui/icons";
import {
  APP_PACKAGE,
  BROWSER_CHOSEN_PARAM,
  buildIntentUrl,
  buildPlayIntentUrl,
  buildPlayUrl,
  handoffDialog,
  handoffPlatform,
  handoffUrl,
  installRoute,
  itmsServicesUrl,
  SESSION_KEY_PREFIX,
  shouldOfferAppHandoff,
  withBrowserChosen,
  type HandoffEnv,
  type HandoffPlatform,
} from "@/lib/app-handoff";
import { canContinueInApp, detectInAppBrowser, escapeUrl, handlesIntents, type InAppBrowser } from "@/lib/in-app-browser";
import type { DeliveryLandingPageData } from "@/lib/types";
import { useEventTheme } from "./EventThemeContext";

/**
 * The ONE dialog a gallery opens with: "Continue in the app" or "Continue in
 * browser". Every phone or tablet visitor is asked, desktops never.
 *
 *   In a real browser  once per event per session (a fresh QR scan or link tap
 *                      asks again; a reload does not). "Continue in browser"
 *                      just closes it.
 *   Inside WhatsApp,   every time, because downloads silently fail there and
 *   Instagram, …       the camera may not open. "Continue in browser" reopens
 *                      the gallery in Safari / the default browser, which does
 *                      not ask again. The dialog stays up behind either choice,
 *                      so a guest who comes back is still held. If the page
 *                      could not get out by itself, the same dialog turns to
 *                      the manual steps; only there, and never on iPhone, can
 *                      a guest carry on where they are.
 *
 * CONTINUE IN THE APP
 *
 *   iOS     copy the handoff link (best effort, for the app's paste offer
 *           after a fresh install), then go to open.vyavasth.in/e/<uid>: that
 *           cross-domain tap opens the app, or the page sends them to the App
 *           Store.
 *   Android intent:// that opens the app, or Play with the install referrer
 *           (the app reads it on first launch and opens this event after
 *           sign-in). Inside a named app's browser the Play Store app is opened
 *           directly when ours did not open; other web views go to Play's web
 *           address, as intents are not dependable there. The link is copied too, as the app's second way back
 *           to this event should Play lose the referrer.
 *
 * DIRECT INSTALL (until the store listings exist): with an APK / manifest
 * URL set, "Continue in the app" opens the app when installed and otherwise
 * installs it from our CDN, then this sheet stays up with the install steps
 * and an "Open my photos in the app" button that lands on this event.
 *
 *   Android the tap downloads the APK directly (a download started by the
 *           tap itself always goes through; Chrome does NOT follow an
 *           intent's fallback to a download, which is what the first version
 *           relied on). Once the app has opened from this browser, a later
 *           visit tries the app first. In-app browsers (WhatsApp, Instagram)
 *           cannot install apps, so there the download is handed to the real
 *           browser.
 *   iOS     itms-services:// (an Ad Hoc build: paid Apple account, devices
 *           registered). Unset until then, so iPhones are not offered.
 *
 * WHICH ROUTE, per platform (lib/app-handoff.ts installRoute):
 *   Android NEXT_PUBLIC_ANDROID_APK_URL set → direct download (wins over Play).
 *           Otherwise Play, but only with NEXT_PUBLIC_PLAY_STORE_LIVE=1.
 *   iOS     NEXT_PUBLIC_IOS_MANIFEST_URL set → Ad Hoc install. Otherwise the
 *           App Store, but only with NEXT_PUBLIC_APP_STORE_ID set.
 *   A platform with none of these is not offered the app at all: no store
 *   suggestion appears until its variable is set.
 *
 * Studio custom domains show it too (D9, default on).
 */
/**
 * Which phones are asked: both, the app is live on the App Store and on Google
 * Play. Android also needs NEXT_PUBLIC_PLAY_STORE_LIVE=1 and
 * NEXT_PUBLIC_PLAY_PACKAGE. An empty list switches the sheet off everywhere.
 */
const APP_HANDOFF_PLATFORMS: readonly HandoffPlatform[] = ["ios", "android"];

const ENV: HandoffEnv = {
  enabled: APP_HANDOFF_PLATFORMS.length > 0 && process.env.NEXT_PUBLIC_GUEST_APP_ENABLED === "1",
  platforms: APP_HANDOFF_PLATFORMS,
  appStoreId: process.env.NEXT_PUBLIC_APP_STORE_ID,
  playPackage: process.env.NEXT_PUBLIC_PLAY_PACKAGE,
  playStoreLive: process.env.NEXT_PUBLIC_PLAY_STORE_LIVE === "1",
  androidApkUrl: process.env.NEXT_PUBLIC_ANDROID_APK_URL,
  iosManifestUrl: process.env.NEXT_PUBLIC_IOS_MANIFEST_URL,
};
/** Shown on the button so a guest on mobile data knows what they're starting. */
const APK_SIZE_LABEL = process.env.NEXT_PUBLIC_ANDROID_APK_SIZE_MB ? `about ${process.env.NEXT_PUBLIC_ANDROID_APK_SIZE_MB} MB` : null;

/** Set once the app has opened from this browser: later visits try it first. */
const APP_SEEN_KEY = "vy-app-opened";
const appSeen = () => {
  try {
    return window.localStorage.getItem(APP_SEEN_KEY) === "1";
  } catch {
    return false;
  }
};
const markAppSeen = () => {
  try {
    window.localStorage.setItem(APP_SEEN_KEY, "1");
  } catch {
    /* the next visit downloads again: harmless */
  }
};

const read = (k: string) => {
  try {
    return window.sessionStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    window.sessionStorage.setItem(k, v);
  } catch {
    /* asked again next time: harmless */
  }
};

/** The guest could not leave the in-app browser and carried on in it. Per tab. */
const STAYED_KEY = "vy-inapp-dismissed";

/** How long a hand-over may take before the page counts as still here. */
const LEAVE_MS = 1600;
/** Shorter where every guest without the app waits it out before Play opens. */
const APP_LEAVE_MS = 1200;

/**
 * Runs `go`, then says whether this page went to the background, which is how
 * a page can tell that another app took over. Returns a cancel.
 */
function tryToLeave(go: () => void, settled: (left: boolean) => void, ms = LEAVE_MS): () => void {
  let left = false;
  const onHide = () => {
    if (document.visibilityState === "hidden") left = true;
  };
  const cancel = () => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onHide);
  };
  document.addEventListener("visibilitychange", onHide);
  const timer = window.setTimeout(() => {
    cancel();
    settled(left);
  }, ms);
  go();
  return cancel;
}

/** Many in-app browsers refuse the clipboard API: fall back to a selection. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.readOnly = true;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      /* refused as well: the steps on screen still work */
    }
    area.remove();
    return ok;
  }
}

/** The app whose own browser this page is in, or null. */
function currentInAppBrowser(): InAppBrowser | null {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  // A gallery saved to the home screen looks like a web view and is not one.
  const standalone = nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true;
  return detectInAppBrowser(nav.userAgent ?? "", standalone);
}

/** The browser choice an in-app browser passed on in the link: kept for this
 *  session and taken out of the address, so a copied link never carries it. */
function takePassedOnChoice(uid: string) {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(BROWSER_CHOSEN_PARAM)) return;
  url.searchParams.delete(BROWSER_CHOSEN_PARAM);
  write(SESSION_KEY_PREFIX + uid, "browser");
  window.history.replaceState(window.history.state, "", url);
}

export function useAppHandoff(uid: string, event: DeliveryLandingPageData) {
  const [dialog, setDialog] = useState<"choice" | "leave" | "none">("none");
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      takePassedOnChoice(uid);
      const nav = window.navigator as Navigator & { userAgentData?: { mobile?: boolean } };
      setDialog(
        handoffDialog({
          canOfferApp: shouldOfferAppHandoff({
            ua: nav.userAgent ?? "",
            uaMobile: nav.userAgentData?.mobile,
            maxTouchPoints: nav.maxTouchPoints ?? 0,
            env: ENV,
            event,
            sessionChoice: null,
          }),
          inApp: currentInAppBrowser() !== null,
          sessionChoice: read(SESSION_KEY_PREFIX + uid),
          stayedHere: read(STAYED_KEY) === "1",
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [uid, event]);
  /** `stay`: carrying on inside an in-app browser that could not be left. */
  const close = (choice: "app" | "browser" | "stay") => {
    if (choice === "stay") write(STAYED_KEY, "1");
    else write(SESSION_KEY_PREFIX + uid, choice);
    setDialog("none");
  };
  return { dialog, close };
}

export function AppHandoffSheet({ uid, offerApp, onClose }: { uid: string; offerApp: boolean; onClose: (c: "app" | "browser" | "stay") => void }) {
  const { theme: t } = useEventTheme();
  const [platform] = useState(() => {
    const nav = window.navigator as Navigator & { userAgentData?: { mobile?: boolean } };
    return handoffPlatform({ ua: nav.userAgent, uaMobile: nav.userAgentData?.mobile, maxTouchPoints: nav.maxTouchPoints ?? 0 });
  });
  const [inApp] = useState(currentInAppBrowser);
  const canLeave = inApp !== null && inApp.platform !== "other";
  const direct = installRoute(platform, ENV) === "direct";
  const [step, setStep] = useState<"choose" | "leave" | "install">(inApp && !canLeave && !offerApp ? "leave" : "choose");
  const [busy, setBusy] = useState<"app" | "browser" | null>(null);
  const [copied, setCopied] = useState(false);
  const store = platform === "ios" ? "App Store" : "Play Store";
  const realBrowser = inApp?.platform === "ios" ? "Safari" : "your browser";
  const pkg = ENV.playPackage ?? APP_PACKAGE;
  const apk = ENV.androidApkUrl ?? "";
  // An in-app browser cannot install an APK: hand the download to the real one.
  const apkInBrowser = inApp ? (escapeUrl(apk, "android") ?? apk) : apk;

  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => panel.current?.focus(), [step]);

  const cancelLeave = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelLeave.current?.(), []);
  function leave(go: () => void, settled: (left: boolean) => void, ms?: number) {
    cancelLeave.current?.();
    cancelLeave.current = tryToLeave(go, settled, ms);
  }
  const goTo = (url: string) => () => {
    window.location.href = url;
  };

  /** The app has the guest now. Inside another app's browser the dialog stays:
   *  coming back there must not land on a gallery that cannot save photos. */
  function handedOver() {
    setBusy(null);
    if (!inApp) onClose("app");
  }

  /** Best effort, inside the tap: the app offers a copied gallery link after a fresh install. */
  const copyHandoffLink = () => void copyText(handoffUrl(uid, ""));

  /** Direct install: when the app does not open, the download starts and the
   *  page stays, so show the steps. */
  function openOrInstall(url: string) {
    leave(goTo(url), (left) => {
      if (left) {
        markAppSeen();
        handedOver();
      } else {
        setBusy(null);
        setStep("install");
      }
    });
  }

  function continueInApp() {
    setBusy("app");
    copyHandoffLink();
    if (direct && platform === "android") {
      // This phone has opened the app from here before: try it first.
      if (!inApp && appSeen()) return openOrInstall(buildIntentUrl(pkg, uid, apk));
      // Start the download from the tap itself, then show the steps.
      goTo(apkInBrowser)();
      setBusy(null);
      setStep("install");
      return;
    }
    if (direct && platform === "ios") return openOrInstall(itmsServicesUrl(ENV.iosManifestUrl!));

    if (platform === "ios") {
      leave(goTo(handoffUrl(uid)), handedOver);
      return;
    }
    // A real browser follows the intent's own fallback to Play.
    if (!inApp) {
      leave(goTo(buildIntentUrl(pkg, uid)), handedOver);
      return;
    }
    const playPage = goTo(buildPlayUrl(pkg, uid));
    if (!handlesIntents(inApp)) {
      leave(playPage, handedOver);
      return;
    }
    // Our app, else the Play Store app, else Play's page in here.
    leave(
      goTo(buildIntentUrl(pkg, uid)),
      (opened) => {
        if (opened) return handedOver();
        leave(goTo(buildPlayIntentUrl(pkg, uid)), (left) => {
          handedOver();
          if (!left) playPage();
        });
      },
      APP_LEAVE_MS,
    );
  }

  function continueInBrowser() {
    if (!inApp) return onClose("browser");
    // The real browser goes straight to the gallery if the app was offered here.
    const here = window.location.href;
    const target = escapeUrl(offerApp ? withBrowserChosen(here) : here, inApp.platform);
    if (!target) return setStep("leave");
    setBusy("browser");
    leave(goTo(target), (left) => {
      setBusy(null);
      if (!left) setStep("leave");
    });
  }

  /** After installing: open the app at this event (the universal / App Link). */
  function openPhotos() {
    if (platform === "ios") {
      leave(goTo(handoffUrl(uid)), handedOver);
      return;
    }
    openOrInstall(buildIntentUrl(pkg, uid, apkInBrowser));
  }

  async function copyGalleryLink() {
    if (!(await copyText(window.location.href))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const appHint = !direct
    ? `Opens the Vyavasth app, or the ${store} if you don’t have it yet`
    : platform === "android"
      ? `Opens the Vyavasth app, or downloads it${APK_SIZE_LABEL ? ` (${APK_SIZE_LABEL})` : ""} if you don’t have it yet`
      : "Opens the Vyavasth app, or installs it if you don’t have it yet";
  const title =
    step === "install" ? "Install the Vyavasth app" : step === "leave" ? `Open in ${realBrowser} to continue` : inApp ? "Where would you like to open your gallery?" : "Get your photos in the app";

  const primary = "flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[15.5px] font-extrabold transition-transform active:scale-[0.98] disabled:cursor-default disabled:opacity-60";
  const secondary = primary.replace("font-extrabold", "font-bold");
  const primaryStyle = { background: t.brand, color: t.onBrand };
  const secondaryStyle = { color: t.text, background: t.card, border: `1px solid ${t.border}` };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center" style={{ background: "rgba(15,11,6,0.55)" }}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-handoff-title"
        tabIndex={-1}
        className="sheet-up max-h-[94dvh] w-full max-w-[460px] overflow-y-auto overscroll-contain rounded-t-[28px] px-6 pb-[calc(20px+env(safe-area-inset-bottom))] pt-6 outline-none"
        style={{ background: t.bg, fontFamily: t.font }}
      >
        <div className="flex items-center gap-3.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/vyavasth-icon.svg" alt="" className="h-12 w-12 shrink-0 rounded-2xl" />
          <h2 id="app-handoff-title" className="text-[21px] font-extrabold leading-tight tracking-[-0.02em]" style={{ color: t.text }}>
            {title}
          </h2>
        </div>

        {step === "choose" && (
          <>
            {inApp && (
              <p className="mt-4 flex gap-2.5 rounded-2xl px-4 py-3 text-[13.5px] font-semibold leading-[1.45]" style={{ background: t.accentWash, color: t.text }}>
                <span className="mt-px shrink-0" style={{ color: t.brand }}>
                  <IconWarningCircle size={18} />
                </span>
                <span>Saving photos and taking a selfie don’t work properly inside {inApp.app ?? "this app"}.</span>
              </p>
            )}
            {offerApp && (
              <>
                <ul className="mt-4 space-y-2.5 text-[14.5px] font-semibold" style={{ color: t.text }}>
                  {["Sign in once for every event", "Save photos straight to your phone", "Get notified when new photos arrive"].map((line) => (
                    <li key={line} className="flex items-center gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ background: t.accentWash, color: t.brand }}>
                        <IconCheck size={12} />
                      </span>
                      {line}
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={continueInApp} disabled={busy !== null} className={`mt-6 ${primary}`} style={primaryStyle}>
                  {busy === "app" ? "Opening…" : "Continue in the app"}
                </button>
                <p className="mt-2 text-center text-[12.5px] font-medium" style={{ color: t.muted }}>
                  {appHint}
                </p>
              </>
            )}
            <button type="button" onClick={continueInBrowser} disabled={busy !== null} className={`${offerApp ? "mt-4" : "mt-6"} ${offerApp ? secondary : primary}`} style={offerApp ? secondaryStyle : primaryStyle}>
              {busy === "browser" ? "Opening…" : "Continue in browser"}
            </button>
            {inApp && (
              <p className="mt-2 text-center text-[12.5px] font-medium" style={{ color: t.muted }}>
                Opens this gallery in {realBrowser}
              </p>
            )}
          </>
        )}

        {step === "leave" && (
          <>
            <p className="mt-4 text-[14px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
              {inApp?.app ?? "This app"} didn’t open it for us. Two quick taps will:
            </p>
            <Steps
              theme={t}
              steps={["Tap the ••• or ⋮ menu at the top or bottom of this screen.", `Choose “Open in browser” (it may say “Open in ${inApp?.platform === "ios" ? "Safari" : "Chrome"}”).`]}
            />
            {canLeave && (
              <button type="button" onClick={continueInBrowser} disabled={busy !== null} className={`mt-6 ${primary}`} style={primaryStyle}>
                <IconBrowser size={18} /> {busy === "browser" ? "Opening…" : "Try again"}
              </button>
            )}
            <button type="button" onClick={copyGalleryLink} className={`mt-3 ${secondary}`} style={secondaryStyle}>
              <IconCopy size={16} /> <span aria-live="polite">{copied ? "Link copied" : `Copy link to paste in ${realBrowser}`}</span>
            </button>
            <div className="mt-2 flex justify-center gap-6">
              {offerApp && <TextButton theme={t} label="Use the app instead" onClick={() => setStep("choose")} />}
              {inApp && canContinueInApp(inApp) && <TextButton theme={t} label="Continue here anyway" onClick={() => onClose("stay")} />}
            </div>
          </>
        )}

        {step === "install" && (
          <>
            <InstallSteps platform={platform} inApp={inApp !== null} apk={apkInBrowser} theme={t} onOpenPhotos={openPhotos} />
            <button type="button" onClick={continueInBrowser} disabled={busy !== null} className={`mt-3 ${secondary}`} style={secondaryStyle}>
              Continue in browser for now
            </button>
          </>
        )}
      </div>
    </div>
  );
}

type SheetTheme = ReturnType<typeof useEventTheme>["theme"];

function InstallSteps({ platform, inApp, apk, theme: t, onOpenPhotos }: { platform: string | null; inApp: boolean; apk: string; theme: SheetTheme; onOpenPhotos: () => void }) {
  const steps =
    platform === "ios"
      ? ["Tap Install when your iPhone asks.", "Wait for Vyavasth to appear on your home screen.", "Come back here and open your photos."]
      : [
          inApp ? "Your download opens in your browser. Let it finish." : "Your download has started. Let it finish.",
          "Tap the downloaded file (or its notification).",
          "If your phone asks, allow installing from your browser, then tap Install.",
          "Come back here and open your photos.",
        ];
  return (
    <>
      <Steps theme={t} steps={steps} />
      <button type="button" onClick={onOpenPhotos} className="mt-6 h-12 w-full cursor-pointer rounded-full text-[15px] font-extrabold active:scale-[0.98]" style={{ background: t.brand, color: t.onBrand }}>
        Open my photos in the app
      </button>
      {platform === "android" && (
        <p className="mt-2 text-center text-[12.5px]" style={{ color: t.muted }}>
          This download isn&apos;t from the Play Store, so Android asks you to confirm.{" "}
          <a href={apk} className="font-bold underline" style={{ color: t.text }}>
            Download again
          </a>
        </p>
      )}
    </>
  );
}

function Steps({ steps, theme: t }: { steps: string[]; theme: SheetTheme }) {
  return (
    <ol className="mt-4 space-y-2.5 text-[14.5px] font-semibold" style={{ color: t.text }}>
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12.5px] font-extrabold" style={{ background: t.brand, color: t.onBrand }}>
            {i + 1}
          </span>
          <span className="pt-0.5">{s}</span>
        </li>
      ))}
    </ol>
  );
}

function TextButton({ label, onClick, theme: t }: { label: string; onClick: () => void; theme: SheetTheme }) {
  return (
    <button type="button" onClick={onClick} className="min-h-[44px] cursor-pointer text-[13.5px] font-bold underline underline-offset-2" style={{ color: t.muted }}>
      {label}
    </button>
  );
}
