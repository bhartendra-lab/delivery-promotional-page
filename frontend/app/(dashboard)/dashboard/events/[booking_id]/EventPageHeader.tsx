"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useGalleryShare } from "@/components/dashboard/useGalleryShare";
import { Button } from "@/components/ui/Button";
import { MOBILE_UPLOAD_ENABLED } from "@/lib/upload-flags";
import { useEvent } from "./EventContext";
import { IconCheck, IconEdit, IconLink, IconUpload, IconWhatsApp } from "@/components/ui/icons";

const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

function formatDate(epoch: number): string {
  const d = new Date(epoch);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * The event page's one header, above the tabs and so on every tab: the cover
 * thumbnail, the name with the Live status menu beside it, one meta line
 * (type, date, what is in it, and the days left when a countdown applies), and
 * Copy link, Share on WhatsApp and Upload. It replaced the name and Upload
 * row inside the Media tab, which said the same thing a second time.
 *
 * `status` is the Live / Deactivated menu (null once the event is archived or
 * expired); `warning` is the countdown text, when there is one.
 */
export function EventPageHeader({
  loading,
  status,
  warning,
  faceSearchOn,
}: {
  loading: boolean;
  status: ReactNode;
  warning: { label: string } | null;
  faceSearchOn: boolean;
}) {
  const { meta, totalCount, folders, engine, coverOpen, toggleCover, openEdit, requestUpload } = useEvent();
  const share = useGalleryShare(
    { name: meta.name, unique_identifier: meta.uniqueIdentifier, background_image: meta.backgroundImage },
    { faceSearchOn },
  );

  const uploading = engine.progress.isUploading || engine.progress.isSavingMetadata;
  const paused = engine.progress.paused;
  const foldersInRun = engine.progress.folders.length;
  const queued = engine.queue.pending.length;
  const queuedNote = queued > 0 ? ` · ${queued} more queued` : "";

  let contents: string;
  if (loading) contents = "Loading…";
  else if (uploading)
    contents = paused
      ? `Paused · ${plural(foldersInRun, "folder")}${queuedNote}`
      : `Importing ${engine.progress.photosTotal.toLocaleString("en-IN")} photos · ${plural(foldersInRun, "folder")}${queuedNote}`;
  else if (totalCount > 0) contents = `${plural(totalCount, "photo")} in ${plural(folders.length, "folder")}`;
  else contents = "No photos yet";
  const details = [meta.type, meta.eventDate != null ? formatDate(meta.eventDate) : null, contents].filter(Boolean).join(" · ");

  return (
    <section className="shrink-0 px-4 pb-3 pt-2 sm:px-6">
      {/* The page's one breadcrumb. The top bar carries none. */}
      <nav aria-label="Breadcrumb" className="type-meta mb-2 flex min-w-0 items-center gap-1.5">
        <Link href="/dashboard/events" className="brand-focus rounded font-semibold no-underline hover:text-[var(--color-brand-ink)] hover:underline">
          Events
        </Link>
        <span aria-hidden>/</span>
        <span aria-current="page" className="min-w-0 truncate font-semibold text-[var(--color-brand-ink)]">
          {loading ? "Event" : meta.name}
        </span>
      </nav>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {!loading && (
          <button
            type="button"
            onClick={toggleCover}
            aria-expanded={coverOpen}
            aria-label={coverOpen ? "Hide cover photo" : "Show cover photo"}
            title={coverOpen ? "Hide cover photo" : "Cover photo"}
            className="brand-focus relative h-[62px] w-[88px] shrink-0 overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-track)] bg-cover"
            style={meta.backgroundImage ? { backgroundImage: `url(${meta.backgroundImage})`, backgroundPosition: meta.backgroundPosition || "center" } : undefined}
          >
            {!meta.backgroundImage && <span className="absolute inset-0 flex items-center justify-center text-[12px] font-bold text-[var(--color-brand-body-strong)]">Cover</span>}
          </button>
        )}

        {/* A floor for the name, so a narrow screen wraps the buttons onto their own line instead of squeezing the name to a letter. */}
        <div className="min-w-[150px] flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="min-w-0 max-w-full truncate text-[26px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">{meta.name}</h1>
            {!loading && status}
            {!loading && (
              <button
                type="button"
                onClick={openEdit}
                aria-label="Edit event details"
                title="Edit event details"
                className="brand-focus inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-[var(--color-brand-body-strong)] hover:bg-[var(--color-brand-ink)]/5 hover:text-[var(--color-brand-ink)]"
              >
                <IconEdit size={15} />
              </button>
            )}
          </div>
          <p className="type-meta mt-1">
            {details}
            {warning && (
              <>
                {" · "}
                <strong className="font-bold text-[var(--color-brand-warning)]">{warning.label}</strong>
              </>
            )}
          </p>
        </div>

        {!loading && (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
            {share.url && (
              <>
                <Button variant="secondary" className="gap-1.5" onClick={() => void share.copy()}>
                  {share.copied ? <IconCheck size={15} /> : <IconLink size={15} />}
                  {share.copied ? "Copied" : "Copy link"}
                </Button>
                <Button variant="secondary" className="gap-1.5" onClick={share.sendWhatsApp}>
                  <IconWhatsApp size={16} />
                  Share on WhatsApp
                </Button>
              </>
            )}
            <span className={MOBILE_UPLOAD_ENABLED ? "contents" : "hidden md:contents"}>
              {/* Stays available during an upload: a new batch joins the queue
                  and starts when the ones ahead of it finish. */}
              <Button
                className="gap-1.5"
                onClick={() => requestUpload("header")}
                title={uploading ? "Pick more photos now — they upload when the current upload finishes" : undefined}
              >
                <IconUpload size={15} />
                {uploading ? "Add to queue" : "Upload"}
              </Button>
            </span>
          </div>
        )}
      </div>
      {!loading && !MOBILE_UPLOAD_ENABLED && (
        <p className="type-meta mt-3 md:hidden">Upload works best on desktop. Open this page on your laptop to add photos.</p>
      )}
    </section>
  );
}
