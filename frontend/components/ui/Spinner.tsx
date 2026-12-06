/**
 * The dashboard's one loading spinner: a ring with a terracotta arc.
 *
 *   <Spinner />                          beside a label ("Working…")
 *   <Spinner tone="inverse" />           inside a filled button
 *   <Spinner size="lg" label="Loading" /> alone on a page, announced
 *
 * Sizes: sm 14px (inline, buttons), md 20px (rows, panels), lg 32px (a page
 * or dialog loading), xl 36px (the payment and free-event waits).
 * Tones: brand (on white), inverse (on a terracotta or red fill), current
 * (takes the text colour, for neutral buttons).
 * Without `label` it is decoration (aria-hidden) and the words beside it
 * carry the state; with `label` it announces itself as a status.
 */
export type SpinnerSize = "sm" | "md" | "lg" | "xl";
export type SpinnerTone = "brand" | "inverse" | "current";

const SIZES: Record<SpinnerSize, string> = {
  sm: "h-3.5 w-3.5 border-[2px]",
  md: "h-5 w-5 border-[2px]",
  lg: "h-8 w-8 border-[3px]",
  xl: "h-9 w-9 border-[3px]",
};

const TONES: Record<SpinnerTone, string> = {
  brand: "border-[var(--color-brand-border)] border-t-[var(--color-brand-terracotta)]",
  inverse: "border-white/60 border-t-white",
  current: "border-current/25 border-t-current",
};

export function Spinner({
  size = "sm",
  tone = "brand",
  label,
  className = "",
}: {
  size?: SpinnerSize;
  tone?: SpinnerTone;
  /** Give it a name only when nothing beside it says what is loading. */
  label?: string;
  className?: string;
}) {
  return (
    <span
      {...(label ? { role: "status", "aria-label": label } : { "aria-hidden": true })}
      className={`inline-block shrink-0 animate-spin rounded-full ${SIZES[size]} ${TONES[tone]} ${className}`.trim()}
    />
  );
}
