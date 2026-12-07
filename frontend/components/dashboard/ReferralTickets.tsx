import { truncateStudioName, type TicketSlot } from "@/lib/referral";

/**
 * The row of referral ticket stubs on Refer a Studio: one per reward the
 * studio can earn. A clean stub is unused. A used one is torn along its
 * perforation and stamped with the studio whose first payment used it.
 *
 * Drawn with one SVG per stub (the outline, the notches, the perforation, the
 * tear) and plain text over it, so the names truncate like any other text.
 * The tear's motion lives in globals.css and only plays on the stub at
 * `tearIndex`, and only when the visitor has not asked for reduced motion.
 */

const W = 96;
const H = 124;
/** Where the perforation runs, and the radius of the notch cut from each side there. */
const PERF_Y = 84;
const NOTCH = 7;

/** The whole stub: rounded corners, a half-circle notch out of each side at the perforation. */
const WHOLE_PATH =
  `M8,0 H${W - 8} Q${W},0 ${W},8 V${PERF_Y - NOTCH} A${NOTCH},${NOTCH} 0 0 0 ${W},${PERF_Y + NOTCH} V${H - 8} Q${W},${H} ${W - 8},${H} ` +
  `H8 Q0,${H} 0,${H - 8} V${PERF_Y + NOTCH} A${NOTCH},${NOTCH} 0 0 0 0,${PERF_Y - NOTCH} V8 Q0,0 8,0 Z`;

/** A ragged edge from x=NOTCH to x=W-NOTCH, as the points of a polyline. */
function zigzag(direction: "ltr" | "rtl"): string {
  const xs: number[] = [];
  for (let x = NOTCH; x <= W - NOTCH; x += 5.5) xs.push(Math.round(x * 10) / 10);
  xs[xs.length - 1] = W - NOTCH;
  if (direction === "rtl") xs.reverse();
  // The ends sit on the perforation line so they meet the notches.
  return xs.map((x, i) => `L${x},${PERF_Y + (i % 2 === 1 && i < xs.length - 1 ? 3 : 0)}`).join(" ");
}

/** The upper part of a torn stub, with the tear along its bottom. */
const TORN_TOP_PATH =
  `M8,0 H${W - 8} Q${W},0 ${W},8 V${PERF_Y - NOTCH} A${NOTCH},${NOTCH} 0 0 0 ${W - NOTCH},${PERF_Y} ${zigzag("rtl")} ` +
  `A${NOTCH},${NOTCH} 0 0 0 0,${PERF_Y - NOTCH} V8 Q0,0 8,0 Z`;

/** The lower part: the same ragged edge on top. It rests a little askew. */
const TORN_BOTTOM_PATH =
  `M${NOTCH},${PERF_Y} ${zigzag("ltr")} A${NOTCH},${NOTCH} 0 0 0 ${W},${PERF_Y + NOTCH} V${H - 8} Q${W},${H} ${W - 8},${H} ` +
  `H8 Q0,${H} 0,${H - 8} V${PERF_Y + NOTCH} A${NOTCH},${NOTCH} 0 0 0 ${NOTCH},${PERF_Y} Z`;

function Stub({ slot, number, tearing }: { slot: TicketSlot; number: number; tearing: boolean }) {
  const label = slot.used
    ? `Ticket ${number}, used by ${slot.studio_name ?? "a studio"}`
    : `Ticket ${number}, not used yet`;
  return (
    <li
      aria-label={label}
      className={`relative h-[124px] w-[96px] shrink-0 select-none ${tearing ? "ticket-tearing" : ""}`}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden focusable="false">
        {slot.used ? (
          <>
            <path d={TORN_TOP_PATH} fill="var(--color-brand-surface-raised)" stroke="var(--color-brand-border)" strokeWidth="1.25" strokeLinejoin="round" />
            <path
              className="ticket-torn"
              d={TORN_BOTTOM_PATH}
              fill="var(--color-brand-bg)"
              stroke="var(--color-brand-border)"
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <path d={WHOLE_PATH} fill="var(--color-brand-surface-raised)" stroke="var(--color-brand-border)" strokeWidth="1.25" strokeLinejoin="round" />
            <line
              x1={NOTCH + 3}
              x2={W - NOTCH - 3}
              y1={PERF_Y}
              y2={PERF_Y}
              stroke="var(--color-brand-outline)"
              strokeWidth="1.25"
              strokeDasharray="2.5 3.5"
              strokeLinecap="round"
            />
          </>
        )}
      </svg>

      {/* The upper part of the stub: its number, and the stamp once it is used. */}
      <div className="absolute inset-x-0 top-0 flex h-[67.7%] flex-col items-center justify-center gap-1 px-2">
        <span className="text-[10px] font-medium text-[var(--color-brand-muted)]">Ticket</span>
        {slot.used ? (
          <span className="ticket-stamp block max-w-full rounded-field border-2 border-[var(--color-brand-terracotta-deep)] px-1 py-0.5 text-center text-[10px] font-semibold leading-tight text-[var(--color-brand-terracotta-deep)]">
            <span className="block truncate">{truncateStudioName(slot.studio_name, 14)}</span>
          </span>
        ) : (
          <span className="text-[26px] font-semibold leading-none tabular-nums text-[var(--color-brand-ink)]">{number}</span>
        )}
      </div>
    </li>
  );
}

export function ReferralTicketRow({ slots, tearIndex }: { slots: TicketSlot[]; tearIndex: number | null }) {
  return (
    <ul role="list" className="flex flex-wrap gap-3">
      {slots.map((slot, i) => (
        <Stub key={i} slot={slot} number={i + 1} tearing={tearIndex === i} />
      ))}
    </ul>
  );
}
