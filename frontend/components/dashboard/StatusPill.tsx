import { EVENT_STATUS_DOT, EVENT_STATUS_HINT, EVENT_STATUS_LABEL, EVENT_STATUS_PILL, type EventDisplayStatus } from "@/lib/event-status";

/**
 * The event's state as a pill: Live, Deactivated, Archived or Expired. One look
 * on every screen (cards, lists, the QR page): fully rounded, 12px bold, a 6px
 * dot. The colours come from EVENT_STATUS_PILL. "Awaiting photos" is not a
 * status and is never drawn here.
 *
 * `onCover` is for a pill laid over a photo: white behind it whatever the
 * status, so it reads on any cover.
 */
export function StatusPill({ status, onCover = false, className = "" }: { status: EventDisplayStatus; onCover?: boolean; className?: string }) {
  const look = EVENT_STATUS_PILL[status];
  return (
    <span
      title={EVENT_STATUS_HINT[status]}
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-[3px] text-[12px] font-bold leading-4 ${onCover ? "shadow-card" : ""} ${className}`}
      style={{
        color: look.fg,
        background: onCover ? "var(--color-brand-surface-raised)" : look.bg,
        borderColor: onCover ? "var(--color-brand-surface-raised)" : look.border,
      }}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: EVENT_STATUS_DOT[status] }} aria-hidden />
      {EVENT_STATUS_LABEL[status]}
    </span>
  );
}
