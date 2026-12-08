"use client";

import { useEffect, useRef, useState } from "react";
import type { ServiceType } from "@/lib/types";
import { isStorageBasedPlan } from "@/lib/types";
import { EVENT_STATUS_DOT, EVENT_STATUS_HINT, EVENT_STATUS_LABEL, EVENT_STATUS_PILL } from "@/lib/event-status";
import { TypeConfirmModal, type ConfirmAction } from "./TypeConfirmModal";
import { IconArchive, IconCaretDown, IconClock, IconLock } from "./icons";
import {
  FIRST_UPLOAD_VALIDITY,
  VALIDITY_CLOSING_SOON_DAYS,
  closesInLabel,
  formatValidityDate,
  pendingValidityDetail,
  validityDaysLeft,
} from "@/lib/event-validity";

/**
 * Pill state, derived by the workspace from the booking's DB fields.
 *
 * Events are LIVE from creation — there is no publish/unpublish and no
 * republish. Uploading media generates embeddings immediately, but that
 * background processing is deliberately NOT shown to the studio: the pill is a
 * status indicator with exactly one control, deactivate/reactivate.
 *
 *   live        — gallery live → green pill, dropdown → Deactivate
 *   deactivated — temporarily off → dropdown → Activate
 */
export type LivePillState = "live" | "deactivated";

/**
 * When a pay per event event closes, as the API reports it. Null on a storage
 * plan event, which has no validity and gets no row.
 */
export type LivePillValidity =
  | {
      pending?: false;
      /** Epoch ms: the last moment the event is live. */
      endsAt: number;
      /** Still live and neither archived nor expired, so it can be extended. */
      extendable: boolean;
      /** Its end has passed: closed to Guests, its photos deleted about a day later. */
      lapsed: boolean;
    }
  | {
      /** Nothing uploaded yet: the validity has not started, so there is no
       *  end to show and nothing to extend. */
      pending: true;
      /** Epoch ms: the latest it starts by itself, or null when unknown. */
      startsBy: number | null;
      /** How many days it runs once started. */
      windowDays: number;
    };

type Props = {
  state: LivePillState;
  /** True while an upload is actively running — the pill is shown but inert. */
  disabled?: boolean;
  /** The booking's own plan. Archive is offered only for Monthly/Yearly. */
  serviceType?: ServiceType | null;
  onActivate: () => Promise<void>;
  onDeactivate: () => Promise<void>;
  /** Archive this booking: start the 7-day countdown to clearing it. The
   *  gallery stays open to Guests until then. */
  onArchive?: () => Promise<void>;
  /** Pay per event only: adds the "Extend validity" row to the menu. */
  validity?: LivePillValidity | null;
  /** Open the extend dialog. */
  onExtend?: () => void;
};

export function LivePill({
  state,
  disabled = false,
  serviceType = null,
  onActivate,
  onDeactivate,
  onArchive,
  validity = null,
  onExtend,
}: Props) {
  const [open, setOpen] = useState(false);
  /** How far the open menu is pulled left so it stays on screen (0 or negative px). */
  const [shiftX, setShiftX] = useState(0);
  const [confirming, setConfirming] = useState<ConfirmAction | null>(null);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Archive is a storage-plan-only control; the pill only ever renders while the
  // booking is published, so no extra status gate is needed here.
  const canArchive = !!onArchive && isStorageBasedPlan(serviceType);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  async function runConfirm() {
    if (!confirming) return;
    setBusy(true);
    try {
      if (confirming === "activate") await onActivate();
      else if (confirming === "archive") await onArchive?.();
      else await onDeactivate();
      setConfirming(null);
    } finally {
      setBusy(false);
    }
  }

  const modal = confirming ? (
    <TypeConfirmModal
      action={confirming}
      // Archive is a simple confirm (no typing); activate/deactivate stay typed.
      requireTyping={confirming !== "archive"}
      busy={busy}
      title={CONFIRM_COPY[confirming].title}
      description={CONFIRM_COPY[confirming].description}
      warningText={CONFIRM_COPY[confirming].warning}
      onConfirm={runConfirm}
      onCancel={() => setConfirming(null)}
    />
  ) : null;

  // The Archive row shared by every dropdown variant (all render while published).
  const archiveRow = canArchive ? (
    <button
      type="button"
      onClick={() => {
        setOpen(false);
        setConfirming("archive");
      }}
      className="flex w-full items-start gap-2.5 border-t border-[var(--color-brand-border)] px-3.5 py-3 text-left hover:bg-[var(--color-brand-bg)]"
    >
      <IconArchive size={15} className="mt-px shrink-0 text-[var(--color-brand-warning)]" />
      <span className="flex-1">
        <span className="block text-[13px] font-semibold text-[var(--color-brand-ink)]">Archive</span>
        <span className="mt-px block text-[13px] text-[var(--color-brand-body-strong)]">
          Start the 7-day countdown. Guests keep the gallery until it clears
        </span>
      </span>
    </button>
  ) : null;

  // "Extend validity", for a pay per event event: in the same menu as
  // Deactivate / Activate, styled like the Archive row. (Archive is a storage
  // plan control, so an event never shows both.) Its second line is the date
  // the event is live till, the countdown once that is within a week, or why
  // it can no longer be extended. The countdown is read when the menu opens.
  const extendRow = validity ? <ExtendRow validity={validity} onExtend={onExtend} close={() => setOpen(false)} /> : null;

  // While uploading, show the current status inert (no actions).
  if (disabled) {
    const word = DISABLED_WORD[state];
    return (
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--color-brand-border)] bg-[var(--color-brand-hover)] py-1.5 pl-3 pr-3 opacity-75">
        <IconLock size={12} className="text-[var(--color-brand-muted)]" />
        <span className="text-[13px] font-semibold text-[var(--color-brand-muted)]">{word}</span>
      </span>
    );
  }

  // ── Live / Deactivated → status pill + dropdown ───────────────────────────
  const isDeactivated = state === "deactivated";
  // The same look as the status pill on cards and lists (EVENT_STATUS_PILL), as a button.
  const look = EVENT_STATUS_PILL[isDeactivated ? "deactivated" : "live"];
  const meta = {
    word: isDeactivated ? EVENT_STATUS_LABEL.deactivated : EVENT_STATUS_LABEL.live,
    dot: isDeactivated ? EVENT_STATUS_DOT.deactivated : EVENT_STATUS_DOT.live,
    fg: look.fg,
    tint: look.bg,
    border: look.border,
  };
  const nextAction: ConfirmAction = isDeactivated ? "activate" : "deactivate";
  const nextLabel = isDeactivated ? "Activate" : "Deactivate";
  const nextDesc = isDeactivated
    ? "Bring the gallery back online for guests"
    : "Temporarily take the gallery offline";
  const nextDot = isDeactivated ? "var(--color-brand-success)" : "var(--color-brand-danger)";

  return (
    <>
      <div className="relative" ref={wrapRef}>
        <button
          type="button"
          onClick={() => {
            // The menu opens from the pill's left edge (the pill sits near the left of the header),
            // pulled back in when it would run off the right of the screen on a phone.
            const left = wrapRef.current?.getBoundingClientRect().left ?? 0;
            setShiftX(Math.min(0, window.innerWidth - 16 - (left + 266)));
            setOpen((o) => !o);
          }}
          title={EVENT_STATUS_HINT[isDeactivated ? "deactivated" : "live"]}
          className="brand-focus inline-flex items-center gap-1.5 rounded-full border py-[3px] pl-2.5 pr-2"
          style={{ background: meta.tint, borderColor: meta.border }}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: meta.dot }} />
          {/* The state's own word only. A fixed "Live" label used to sit in front of it in both states, so a
              deactivated gallery read "Live Deactivated". */}
          <span className="text-[12px] font-bold leading-4" style={{ color: meta.fg }}>{meta.word}</span>
          <IconCaretDown size={12} className="ml-px" style={{ color: meta.fg }} />
        </button>

        {open && (
          <div style={{ left: shiftX }} className="absolute top-[calc(100%+8px)] z-40 w-[266px] overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-white shadow-float">
            <div className="border-b border-[var(--color-brand-border)] px-3.5 pb-2 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Gallery availability
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setConfirming(nextAction);
              }}
              className="flex w-full items-start gap-2.5 px-3.5 py-3 text-left hover:bg-[var(--color-brand-bg)]"
            >
              <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: nextDot }} />
              <span className="flex-1">
                <span className="block text-[13px] font-semibold text-[var(--color-brand-ink)]">{nextLabel}</span>
                <span className="mt-px block text-[13px] text-[var(--color-brand-body-strong)]">{nextDesc}</span>
              </span>
            </button>
            {extendRow}
            {archiveRow}
          </div>
        )}
      </div>
      {modal}
    </>
  );
}

function ExtendRow({
  validity,
  onExtend,
  close,
}: {
  validity: LivePillValidity;
  onExtend?: () => void;
  close: () => void;
}) {
  // Mounted only while the menu is open, so this is "now" as of opening it.
  const [now] = useState(() => Date.now());
  if (validity.pending) return <PendingValidityRow validity={validity} />;
  const date = formatValidityDate(validity.endsAt);
  const closingSoon = !validity.lapsed && validityDaysLeft(validity.endsAt, now) <= VALIDITY_CLOSING_SOON_DAYS;
  const canExtend = validity.extendable && !validity.lapsed && !!onExtend;
  const detail = validity.lapsed
    ? `Closed on ${date}. It can no longer be extended.`
    : closingSoon
      ? `${closesInLabel(validity.endsAt, now)}, on ${date}`
      : `Live till ${date}`;
  return (
    <button
      type="button"
      disabled={!canExtend}
      onClick={() => {
        close();
        onExtend?.();
      }}
      className="flex w-full items-start gap-2.5 border-t border-[var(--color-brand-border)] px-3.5 py-3 text-left hover:bg-[var(--color-brand-bg)] disabled:cursor-not-allowed disabled:hover:bg-transparent"
    >
      <IconClock
        size={15}
        className={`mt-px shrink-0 ${canExtend ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"}`}
      />
      <span className="flex-1">
        <span
          className={`block text-[13px] font-semibold ${canExtend ? "text-[var(--color-brand-ink)]" : "text-[var(--color-brand-muted)]"}`}
        >
          Extend validity
        </span>
        <span
          className="mt-px block text-[12px]"
          style={{ color: closingSoon ? "var(--color-brand-warning)" : "var(--color-brand-muted)" }}
        >
          {detail}
        </span>
      </span>
    </button>
  );
}

/** The validity row while nothing is uploaded: informative, never clickable. */
function PendingValidityRow({ validity }: { validity: Extract<LivePillValidity, { pending: true }> }) {
  return (
    <div className="flex w-full items-start gap-2.5 border-t border-[var(--color-brand-border)] px-3.5 py-3 text-left">
      <IconClock size={15} className="mt-px shrink-0 text-[var(--color-brand-muted)]" />
      <span className="flex-1">
        <span className="block text-[13px] font-semibold text-[var(--color-brand-ink)]">{FIRST_UPLOAD_VALIDITY.pendingTitle}</span>
        <span className="mt-px block text-[13px] text-[var(--color-brand-body-strong)]">
          {pendingValidityDetail(validity.windowDays, validity.startsBy)}
        </span>
      </span>
    </div>
  );
}

const CONFIRM_COPY: Record<ConfirmAction, { title: string; description: string; warning: string | null }> = {
  activate: {
    title: "Activate gallery?",
    description: "This brings the gallery back online. Guests will be able to open the shared link again immediately.",
    warning: null,
  },
  deactivate: {
    title: "Deactivate gallery?",
    description:
      "This temporarily takes the gallery offline. Guests who open the link see an “unavailable” message until you reactivate. Your media and design are kept.",
    warning: "Any guests currently viewing the gallery will lose access immediately.",
  },
  archive: {
    title: "Archive this event?",
    description:
      "This starts a 7 day countdown. Guests can still open the gallery and see how many days are left, and its Clients are sent their memory lane link at 9 PM. After the 7 days its photos are permanently cleared, unless you restore it first.",
    warning: null,
  },
  // Not triggered from the pill, but present so the copy map stays exhaustive.
  delete: {
    title: "Clear this event's data?",
    description: "This permanently removes every photo and all face-search data for this event.",
    warning: "Only the cover photo is kept. This cannot be undone.",
  },
};

const DISABLED_WORD: Record<LivePillState, string> = {
  live: EVENT_STATUS_LABEL.live,
  deactivated: EVENT_STATUS_LABEL.deactivated,
};
