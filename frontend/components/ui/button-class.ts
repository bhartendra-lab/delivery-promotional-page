/** Classes for the dashboard Button; see Button.tsx. Kept JSX-free so node:test can load it. */
export type ButtonVariant = "primary" | "secondary" | "danger";
export type ButtonSize = "xs" | "sm" | "md" | "touch" | "lg";

const BASE =
  "brand-focus inline-flex items-center justify-center gap-2 rounded-field transition-colors disabled:cursor-not-allowed disabled:opacity-60";

/** Height, padding and label size travel together. */
const SIZES: Record<ButtonSize, string> = {
  xs: "h-8 px-3 text-[12.5px]", // 32px: row actions
  sm: "h-9 px-3.5 text-[13px]", // 36px: compact toolbars
  md: "h-10 px-4 text-[14px]", // 40px: the default
  touch: "h-11 px-4 text-[14px]", // 44px: primary actions on phones
  lg: "h-12 px-6 text-[14px]", // 48px: a page's single call to action
};

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--color-brand-terracotta)] font-semibold text-white hover:bg-[var(--color-brand-terracotta-deep)]",
  secondary:
    "border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] font-medium text-[var(--color-brand-ink)] hover:border-[var(--color-brand-outline)]",
  danger: "bg-[var(--color-brand-danger)] font-semibold text-white hover:opacity-90",
};

/** Default classes a caller's class of the same group replaces (unprefixed only). */
const GROUPS: RegExp[] = [
  /^px-/,
  /^gap-/,
  /^font-(?:normal|medium|semibold|bold)$/,
  /^justify-/,
  /^rounded(?:-|$)/,
];

function merge(defaults: string, extra: string): string {
  const extras = extra.split(/\s+/).filter(Boolean);
  const kept = defaults
    .split(/\s+/)
    .filter((d) => !GROUPS.some((g) => g.test(d) && extras.some((e) => g.test(e))));
  return [...kept, ...extras].join(" ");
}

export function buttonClass({
  variant = "primary",
  size = "md",
  className = "",
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return merge(`${BASE} ${SIZES[size]} ${VARIANTS[variant]}`, className);
}
