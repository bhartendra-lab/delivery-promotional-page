"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { getAllGuests } from "@/lib/api";
import type { Guest } from "@/lib/types";
import { galleryUrlFor } from "@/lib/gallery-url";
import { VYAVASTH_BASE_URL } from "@/lib/site-url";
import { guestInvite } from "@/lib/guest-invite";
import { withPreviewVersion } from "@/lib/preview-version";
import { readShareLang } from "@/lib/share-lang-store";
import { useCompany } from "@/lib/useCompany";
import { trackEvent } from "@/lib/analytics";
import { NOTIFY_FIRST_LINE, NOTIFY_LATER_LINE, reachableLine, uploadSuccessHeadline } from "@/lib/upload-success-copy";
import { IconCheck, IconCopy, IconWhatsApp } from "./icons";
import { Button } from "@/components/ui/Button";
import type { UploadFailure } from "@/lib/upload-failure";
import { UploadFailureButton, UploadFailureNotice } from "./UploadFailedModal";
import { useEvent } from "./EventContext";
import { useGalleryGettingReady } from "./useGalleryGettingReady";
import { clientNotifyLine, gettingReadyLine, readyInLabel } from "@/lib/gallery-processing";
import { coupleSlotsMissingNumber, eventClientsToAdd, hasClientNumber } from "@/lib/event-clients";
import { CoupleContactsCard } from "./CoupleContactsCard";
import { EventClientsCard } from "./EventClientsCard";

/**
 * Shown when an upload run finishes, in place of the old banner (which stays
 * as a component for other uses). It says the gallery is live, offers the same
 * two share actions as Access & Sharing (Copy link, WhatsApp, in the language
 * the studio last chose there), and tells the truth about guest messages:
 * nothing is sent at upload, the first "gallery is live" message goes once the
 * photos finish processing, and later ones go at most once a day (see
 * lib/upload-success-copy.ts for where each fact comes from).
 *
 * The count of people who can be messaged comes from the guest list the
 * dashboard already has an endpoint for; if it cannot be read, that line is
 * simply left out.
 */
export function UploadSuccessModal({
  open,
  onClose,
  bookingId,
  count,
  failure,
  onChooseAgain,
  onRetrySave,
  eventName,
  uniqueIdentifier,
  faceSearchOn,
  coverUrl,
  coverPosition,
}: {
  open: boolean;
  onClose: () => void;
  bookingId: string;
  count: number;
  /** Photos of the same upload that didn't make it, with the way to finish them. */
  failure: UploadFailure | null;
  onChooseAgain: () => void;
  onRetrySave: () => void;
  eventName: string;
  uniqueIdentifier?: string;
  faceSearchOn: boolean;
  coverUrl?: string;
  coverPosition?: string;
}) {
  const company = useCompany();
  // While the AI is still reading the photos (face search on), the dialog says
  // the gallery is getting ready, with the time, and gets the Client's number
  // if there is none: their WhatsApp then goes by itself once it is ready.
  const { meta } = useEvent();
  const { status, gettingReady } = useGalleryGettingReady();
  const hasNumbers = hasClientNumber(meta.clients);
  const coupleSlots = coupleSlotsMissingNumber(meta.type, meta.clients);
  const toAdd = eventClientsToAdd(meta.type, meta.clients);
  const clientLine = gettingReady && status ? clientNotifyLine(status, { hasClientNumbers: hasNumbers }) : null;
  const eta = gettingReady ? readyInLabel(status) : null;
  const shareUrl = withPreviewVersion(galleryUrlFor(company, uniqueIdentifier, VYAVASTH_BASE_URL) ?? "", coverUrl, coverPosition);
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getAllGuests(bookingId)
      .then((res) => {
        if (!cancelled) setGuests(res.guests ?? []);
      })
      .catch(() => {
        if (!cancelled) setGuests(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, bookingId]);

  const reachable = reachableLine(guests);

  const copyLink = () => {
    if (!shareUrl) return;
    void navigator.clipboard?.writeText(shareUrl);
    trackEvent("gallery_link_copied", { location: "upload_done" });
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const shareWhatsApp = () => {
    if (!shareUrl) return;
    const lang = readShareLang();
    const message = guestInvite({ templates: company?.guest_message_templates, eventName, url: shareUrl, faceSearchOn, lang });
    trackEvent("invite_shared", { channel: "whatsapp", language: lang });
    window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={gettingReady ? "Your gallery is getting ready" : "Your gallery is live"}
      subtitle={uploadSuccessHeadline(count)}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant={failure ? "secondary" : "primary"}
            onClick={onClose}
            className="px-5"
          >
            Done
          </Button>
          {failure && <UploadFailureButton failure={failure} onChooseAgain={onChooseAgain} onRetrySave={onRetrySave} />}
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {failure && <UploadFailureNotice failure={failure} />}
        {gettingReady && status ? (
          <p className="type-body">{gettingReadyLine(status)}</p>
        ) : (
          <p className="type-body">The new photos are now part of the gallery your guests open.</p>
        )}

        {clientLine && (
          <div
            className="flex flex-col gap-3 rounded-field border px-4 py-3.5"
            style={{ background: "var(--color-brand-warning-soft)", borderColor: "var(--color-brand-warning-border)" }}
          >
            <p className="type-body font-semibold text-[var(--color-brand-ink)]">{clientLine.text}</p>
            {clientLine.askForNumbers &&
              (coupleSlots.length > 0 ? (
                <CoupleContactsCard key={JSON.stringify(meta.clients ?? [])} slots={coupleSlots} onAdded={() => {}} />
              ) : toAdd.names.length > 0 || toAdd.room > 0 ? (
                <div className="rounded-field border border-[var(--color-brand-border)] bg-white p-3">
                  <EventClientsCard
                    key={JSON.stringify(meta.clients ?? [])}
                    knownNames={toAdd.names}
                    room={toAdd.room}
                    onAdded={() => {}}
                    compact
                  />
                </div>
              ) : null)}
          </div>
        )}

        {gettingReady && (
          <p className="type-body text-[var(--color-brand-muted)]">
            {`Best to share the link once it is ready${eta ? `, in ${eta}` : ""}: until then guests can't find their photos with a selfie. You can still share now.`}
          </p>
        )}

        {shareUrl && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary"
              type="button"
              onClick={copyLink}
              className="gap-1.5 px-3.5"
            >
              {copied ? <IconCheck size={15} className="text-[var(--color-brand-success)]" /> : <IconCopy size={15} />}
              {copied ? "Copied" : "Copy link"}
            </Button>
            <button
              type="button"
              onClick={shareWhatsApp}
              className="brand-focus inline-flex h-10 items-center gap-1.5 rounded-field px-3.5 text-[12.5px] font-semibold text-white"
              style={{ background: "var(--color-whatsapp)" }}
            >
              <IconWhatsApp size={16} />
              WhatsApp
            </button>
          </div>
        )}

        {!gettingReady && (
        <div className="rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-4 py-3.5">
          <p className="type-label mb-2">What your guests are told</p>
          <ul className="flex flex-col gap-1.5">
            <li className="type-body">{NOTIFY_FIRST_LINE}</li>
            <li className="type-body">{NOTIFY_LATER_LINE}</li>
            {reachable && <li className="type-body">{reachable}</li>}
          </ul>
        </div>
        )}
      </div>
    </Modal>
  );
}
