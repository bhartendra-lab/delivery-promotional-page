"use client";

import { useState, useSyncExternalStore } from "react";
import { IconCheck, IconDownload, IconMobile, IconMonitor } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { phoneStoreFrom, studioAppEventUrl, studioAppStoreUrl } from "@/lib/studio-device";

const never = () => () => {};

/** Which store this phone uses; null until the browser is known. */
function usePhoneStore(): "ios" | "android" | null {
  return useSyncExternalStore(never, () => phoneStoreFrom({ ua: navigator.userAgent }), () => null);
}

/** Sends this event's address to the studio's own computer: the phone's share sheet, or the clipboard. */
function useSendToComputer(bookingId: string) {
  const [copied, setCopied] = useState(false);
  async function send() {
    const url = `${window.location.origin}/dashboard/events/${encodeURIComponent(bookingId)}?upload=1`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Upload on Vyavasth", text: "Open this on your computer to upload the event's photos:", url });
        return;
      }
    } catch (err) {
      // Closing the share sheet is an answer. Any other failure falls back to copying.
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this link and open it on your computer", url);
    }
  }
  return { copied, send };
}

/**
 * What a phone shows wherever photos would be added (usePhoneUploadBlocked):
 * get the Studio app, open it when it is already there, or send this event to
 * a computer. Everything else about the event still works in the browser.
 */
export function StudioAppUploadPanel({ bookingId, compact = false }: { bookingId: string; compact?: boolean }) {
  const store = usePhoneStore();
  const { copied, send } = useSendToComputer(bookingId);
  const linkClass = "brand-focus rounded font-semibold text-[var(--color-brand-terracotta-deep)] underline underline-offset-2";

  return (
    <div className={`flex flex-col items-center text-center ${compact ? "gap-3" : "gap-4"}`}>
      {!compact && (
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-card bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]">
          <IconMobile size={26} />
        </span>
      )}
      <div>
        <h3 className="text-balance text-[20px] font-bold leading-snug tracking-tight text-[var(--color-brand-ink)]">Add your photos with the Studio app</h3>
        <p className="type-body mx-auto mt-1.5 max-w-[340px]">
          Please use our mobile app to upload your photos, or open this event on a computer.
        </p>
      </div>
      <div className="flex w-full max-w-[340px] flex-col gap-2.5">
        <a
          href={store ? studioAppStoreUrl(store) : "/get-app"}
          target="_blank"
          rel="noopener"
          className="brand-focus inline-flex h-12 w-full items-center justify-center gap-2 rounded-field bg-[var(--color-brand-terracotta)] px-5 text-[15px] font-semibold text-white hover:bg-[var(--color-brand-terracotta-deep)]"
        >
          <IconDownload size={17} />
          Download the app
        </a>
        <Button variant="secondary" size="touch" onClick={() => void send()} className="w-full gap-2">
          {copied ? <IconCheck size={17} /> : <IconMonitor size={17} />}
          <span aria-live="polite">{copied ? "Link copied" : "Send link to my computer"}</span>
        </Button>
      </div>
      {store && (
        <p className="text-[13.5px] text-[var(--color-brand-body)]">
          Already have the app?{" "}
          <a href={studioAppEventUrl(store, bookingId)} className={`${linkClass} inline-block py-2`}>
            Open it
          </a>
        </p>
      )}
    </div>
  );
}

/**
 * On a computer, in the upload dialog, every time: the Studio app sends photos
 * from the camera while the event is still going on. Never in the way: it
 * asks for nothing and the upload goes on without it.
 */
export function StudioAppPromo() {
  return (
    <aside
      aria-label="Studio app"
      className="flex shrink-0 items-center gap-4 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-terracotta-soft)] px-6 py-3"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/studio-app-qr.svg"
        alt="QR code to download the Studio app"
        width={76}
        height={76}
        className="h-[76px] w-[76px] shrink-0 rounded-md bg-white p-1"
      />
      <div className="min-w-0">
        <p className="text-[13.5px] font-bold leading-snug text-[var(--color-brand-ink)]">Event still going on?</p>
        <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--color-brand-ink)]">
          Connect your camera to your phone and send photos straight to the gallery with the Studio app. Scan to download it.
        </p>
        <p className="mt-1 text-[11.5px] leading-snug text-[var(--color-brand-muted)]">
          iPhone 14 and older also need Apple&apos;s camera adapter.
        </p>
      </div>
    </aside>
  );
}
