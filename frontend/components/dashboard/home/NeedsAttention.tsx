"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { dismissDashboardAttention, getAllBookings, getDashboardAttention, updateGalleryActivationStatus } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import {
  ATTENTION_MAX_ROWS,
  attentionDismissKey,
  attentionTitle,
  groupSummary,
  mergeAttention,
  withEventReading,
  type AttentionGroup,
  type AttentionRow,
  type UploadItem,
} from "@/lib/dashboard-home";
import { eventDisplayStatus } from "@/lib/event-status";
import type { Booking } from "@/lib/types";
import { IconX } from "@/components/ui/icons";
import { useActiveUploads } from "@/lib/r2-upload/useActiveUploads";
import { StatusPill } from "@/components/dashboard/StatusPill";
import { BlockError, BlockShell } from "./BlockShell";
import { useLoader } from "./useLoader";
import { Button, buttonClass } from "@/components/ui/Button";

const eventHref = (id: string) => `/dashboard/events/${encodeURIComponent(id)}`;

/** What the rows share: the confirm step, the busy flag, the per step error, and the two actions. */
type Ctl = {
  confirmId: string | null;
  setConfirmId: (id: string | null) => void;
  busyId: string | null;
  stepError: { key: string; message: string } | null;
  reactivate: (step: AttentionRow) => void;
  dismiss: (step: AttentionRow) => void;
};

/**
 * Needs attention: one item per event, with that event's steps inside it (up
 * to 6 events, and every event once View all is opened, in place), each step
 * with its own action and its own cross. Nothing at all when nothing needs
 * doing. Events needing attention come from the server (one row per step; the
 * grouping is done here); uploads running in this browser are added on top.
 * The cross on a step closes it for good, for that event only (stored on its
 * booking), and leaves the event's other steps.
 *
 * The cover and the real status of each event come from the event list, one
 * request for all of them. If it fails the rows still work: a plain cover
 * block, and a status read from the steps.
 */
export function NeedsAttention({ onChanged }: { onChanged?: () => void }) {
  const load = useCallback(() => getDashboardAttention(), []);
  const { state, reload } = useLoader(load);
  const loadEvents = useCallback(() => getAllBookings({ view: "all", sort: "activity_desc", limit: 100 }), []);
  const { state: eventsState } = useLoader(loadEvents);
  const eventById = useMemo(() => {
    const map = new Map<string, Booking>();
    if (eventsState.status === "ok") for (const b of eventsState.data.bookings) map.set(b._id, b);
    return map;
  }, [eventsState]);

  const active = useActiveUploads();
  const uploads = useMemo<UploadItem[]>(
    // A queue whose next batch couldn't start is waiting on the studio, like a pause.
    () => active.map((u) => ({ booking_id: u.bookingId, name: u.name, paused: u.paused || u.queueStalled, percent: u.percent })),
    [active],
  );
  // Steps closed in this visit, hidden at once while the server records it.
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState(false);
  const merged = useMemo(() => {
    if (state.status !== "ok") return null;
    const items = state.data.items.filter((i) => !closed.has(`${attentionDismissKey(i)}:${i.booking_id}`));
    const total = Math.max(items.length, state.data.total - (state.data.items.length - items.length));
    return mergeAttention(items, uploads, expanded ? Number.POSITIVE_INFINITY : ATTENTION_MAX_ROWS, total);
  }, [state, uploads, closed, expanded]);

  // Reactivate is a one tap action with a confirm step, so a stray tap cannot put a gallery live.
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [stepError, setStepError] = useState<{ key: string; message: string } | null>(null);

  async function dismiss(step: AttentionRow) {
    if (!step.dismissKey) return;
    setStepError(null);
    setClosed((prev) => new Set(prev).add(step.key));
    try {
      await dismissDashboardAttention(step.booking_id, step.dismissKey);
      reload();
    } catch (err) {
      setClosed((prev) => {
        const next = new Set(prev);
        next.delete(step.key);
        return next;
      });
      setStepError({ key: step.key, message: err instanceof Error ? err.message : "Could not remove this. Try again." });
    }
  }

  async function reactivate(step: AttentionRow) {
    setBusyId(step.booking_id);
    setStepError(null);
    try {
      await updateGalleryActivationStatus(step.booking_id, true);
      setConfirmId(null);
      reload();
      onChanged?.();
    } catch (err) {
      setStepError({ key: step.key, message: err instanceof Error ? err.message : "Could not reactivate. Try again." });
    } finally {
      setBusyId(null);
    }
  }

  // Nothing to act on: the block takes no room at all rather than saying so.
  if (merged && merged.groups.length === 0) return null;

  const ctl: Ctl = { confirmId, setConfirmId, busyId, stepError, reactivate: (s) => void reactivate(s), dismiss: (s) => void dismiss(s) };
  const eventCount = merged ? merged.groups.length + merged.hidden : 0;

  return (
    <BlockShell
      title={merged ? attentionTitle(eventCount) : "Needs attention"}
      action={
        merged && (expanded || merged.hidden > 0) ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="brand-focus text-sm font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
          >
            {expanded ? "Show less" : `View all (${merged.hidden} more)`}
          </button>
        ) : undefined
      }
    >
      {state.status === "loading" ? (
        <AttentionSkeleton />
      ) : state.status === "error" ? (
        <BlockError message="Could not load what needs your attention." onRetry={reload} />
      ) : (
        <ul className="divide-y divide-[var(--color-brand-border)] overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)]">
          {merged?.groups.map((group) =>
            group.steps.length === 1 ? (
              <SingleRow key={group.key} group={group} ctl={ctl} />
            ) : (
              <EventRow key={group.key} group={group} event={eventById.get(group.booking_id)} ctl={ctl} />
            ),
          )}
        </ul>
      )}
    </BlockShell>
  );
}

/** The step's one action: a link (filled when it is the main job), or Reactivate with its confirm. Nothing for a status only step. */
function StepAction({ step, ctl }: { step: AttentionRow; ctl: Ctl }) {
  const a = step.action;
  if (!a) return null;
  if ("reactivate" in a) {
    return ctl.confirmId === step.booking_id ? (
      <span className="flex shrink-0 items-center gap-2">
        <Button size="xs" disabled={ctl.busyId === step.booking_id} onClick={() => ctl.reactivate(step)}>
          {ctl.busyId === step.booking_id ? "Reactivating…" : "Make it live again"}
        </Button>
        <button type="button" onClick={() => ctl.setConfirmId(null)} className="brand-focus text-[13px] font-semibold text-[var(--color-brand-body-strong)] hover:text-[var(--color-brand-ink)]">
          Cancel
        </button>
      </span>
    ) : (
      <Button
        size="xs"
        variant="secondary"
        className="shrink-0"
        onClick={() => {
          trackEvent("dashboard_attention_clicked", { kind: step.kind });
          ctl.setConfirmId(step.booking_id);
        }}
      >
        {a.label}
      </Button>
    );
  }
  return (
    <Link
      href={a.href}
      onClick={() => trackEvent("dashboard_attention_clicked", { kind: step.kind })}
      className={buttonClass({ variant: a.primary ? "primary" : "secondary", size: "xs", className: "shrink-0" })}
    >
      {a.label}
    </Link>
  );
}

function DismissButton({ step, ctl }: { step: AttentionRow; ctl: Ctl }) {
  if (!step.dismissKey) return null;
  return (
    <button
      type="button"
      onClick={() => ctl.dismiss(step)}
      aria-label={`Remove "${step.text}" from Needs attention for ${step.name}`}
      title="Don't show this again"
      className="brand-focus -mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--color-brand-muted)] transition-colors hover:bg-[var(--color-brand-border)] hover:text-[var(--color-brand-ink)]"
    >
      <IconX size={13} />
    </button>
  );
}

function StepError({ step, ctl }: { step: AttentionRow; ctl: Ctl }) {
  return ctl.stepError?.key === step.key ? (
    <p role="alert" className="mt-1 basis-full text-[13px] text-[var(--color-brand-danger)]">
      {ctl.stepError.message}
    </p>
  ) : null;
}

/** An event with one step: one row, the name and the step, as it always was. */
function SingleRow({ group, ctl }: { group: AttentionGroup; ctl: Ctl }) {
  const step = group.steps[0];
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <Link href={eventHref(group.booking_id)} className="brand-focus type-title block truncate hover:underline">
          {group.name}
        </Link>
        <p className="type-meta">{step.text}</p>
        <StepError step={step} ctl={ctl} />
      </div>
      <StepAction step={step} ctl={ctl} />
      <DismissButton step={step} ctl={ctl} />
    </li>
  );
}

/** An event with several steps: its cover, name and status, then each step in a box with its own number, action and cross. */
function EventRow({ group, event, ctl }: { group: AttentionGroup; event: Booking | undefined; ctl: Ctl }) {
  const read = withEventReading(group, event);
  const summary = groupSummary(read);
  const status = event ? eventDisplayStatus(event) : read.status;
  return (
    <li className="px-4 py-4">
      <div className="flex items-start gap-3.5">
        <Link
          href={eventHref(group.booking_id)}
          tabIndex={-1}
          aria-hidden
          className="h-14 w-20 shrink-0 rounded-field bg-[var(--color-brand-track)] bg-cover bg-center"
          style={event?.background_image ? { backgroundImage: `url(${event.background_image})` } : undefined}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={eventHref(group.booking_id)} className="brand-focus type-title min-w-0 truncate hover:underline">
              {group.name}
            </Link>
            <StatusPill status={status} />
          </div>
          {summary && <p className="type-meta mt-1">{summary}</p>}
        </div>
      </div>
      <ol className="mt-3 divide-y divide-[var(--color-brand-divider)] overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)]">
        {group.steps.map((step, i) => (
          <li key={step.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-ink)] text-[12px] font-bold leading-none text-white">
              {i + 1}
            </span>
            <span className="type-body min-w-0 flex-1">{step.text}</span>
            <StepAction step={step} ctl={ctl} />
            <DismissButton step={step} ctl={ctl} />
            <StepError step={step} ctl={ctl} />
          </li>
        ))}
      </ol>
    </li>
  );
}

function AttentionSkeleton() {
  return (
    <div className="divide-y divide-[var(--color-brand-border)] overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)]" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-2">
            <div className="skeleton h-4 w-40 rounded" />
            <div className="skeleton h-3.5 w-56 rounded" />
          </div>
          <div className="skeleton h-8 w-20 rounded-field" />
        </div>
      ))}
    </div>
  );
}
