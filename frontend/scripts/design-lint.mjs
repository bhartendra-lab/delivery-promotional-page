#!/usr/bin/env node
/**
 * Design lint for the studio dashboard: flags drift from the design system
 * (Design System v2, synced Dec 2026). No dependencies.
 *
 *   npm run lint:design             report, exit 1 if anything is found
 *   npm run lint:design -- --quiet  counts per rule only
 *
 * Guest-gallery screens (components/event, components/validity, app/(client))
 * are themed per event and are not checked. The login page is a marketing panel
 * with its own display type and is skipped too. `design-lint-ignore-next-line`
 * in a comment exempts the line below it. Arbitrary radii above 24px
 * (device frames in previews) are allowed. Put `design-lint-ignore` in a
 * comment on a line to exempt it on purpose.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCOPE = [
  "app/(dashboard)", "components/dashboard", "components/ui", "components/billing",
  "components/settings", "components/onboarding", "components/ConsentBanner.tsx", "app/delete-account", "app/delete-studio-account",
];
const SKIP = ["app/(dashboard)/login/", "components/ui/Spinner.tsx"];

const RULES = [
  { id: "radius", re: /\brounded-(?:[tblr]{1,2}-)?(?:lg|xl|2xl|3xl|pill|\[(?:\d|1\d|2[0-4])px\])(?![\w-])/g,
    hint: "use rounded-field (controls), rounded-menu (popovers), rounded-card (cards, dialogs), rounded-sheet or rounded-panel (the app frame's content panel)" },
  { id: "chrome-literal", re: /#F2EFE9/gi,
    hint: "the app frame colour is the --color-brand-chrome token; never write its value" },
  { id: "shadow", re: /\bshadow-\[[^\]]*rgba\(42,\s*34,\s*24[^\]]*\]/g,
    hint: "use shadow-card, -raised, -tooltip, -float, -menu, -modal, -up or -knob" },
  { id: "half-pixel", re: /\btext-\[(?!12\.5px)\d+\.\dpx\]/g,
    hint: "the scale has whole pixels plus 12.5px; round to the nearest step" },
  { id: "raw-hex", re: /\b(?:bg|text|border|fill|stroke|ring|outline|divide|from|to|via)-\[#[0-9a-fA-F]{3,8}\]/g,
    hint: "use a --color-brand-* token" },
  { id: "small-terracotta-text", re: /(?<![\w:-])text-\[var\(--color-brand-terracotta\)\](?=[^"`]*\b(?:font-(?:medium|semibold|bold)|text-(?:xs|sm|\[\d)))/g,
    hint: "terracotta text is 4.36:1; use --color-brand-terracotta-deep for words, keep --color-brand-terracotta for icons and fills" },
  { id: "extrabold", re: /(?<![\w:-])font-extrabold\b/g,
    hint: "Plus Jakarta Sans is loaded at 400-700; use font-bold" },
  { id: "hand-made-button", re: /brand-focus inline-flex h-(?:8|9|10|11|12)\b[^"`]*bg-\[var\(--color-brand-(?:terracotta|danger)\)\]/g,
    hint: "use <Button> (or buttonClass for a Link) from components/ui/Button" },
  { id: "hand-made-spinner", re: /\banimate-spin\b/g,
    hint: "use <Spinner> from components/ui/Spinner" },
  { id: "z-index", re: /(?<![\w-])z-(?:50|\[\d+\])(?![\w\]])/g,
    hint: "use a named layer, z-(--layer-dialog|popover|overlay|viewer|confirm|toast|nested|tooltip); plain z-10 to z-40 for in-page stacking" },
  // Design System v2, Dec 2026 text fix. The rules below keep it from drifting back.
  { id: "font-smoothing", re: /(?<![\w-])(?:subpixel-)?antialiased\b|font-smoothing/g,
    hint: "font smoothing is left to the browser; do not set it (it made the text look thin)" },
  { id: "stat-label-uppercase", re: /type-stat-label[^"`]*(?<![\w-])uppercase\b|(?<![\w-])uppercase\b[^"`]*type-stat-label/g,
    hint: "stat labels are sentence case, 14px/600 ink; uppercase is for section labels (type-label) only" },
  { id: "event-type-badge", re: /\bEventBadge\b/g,
    hint: "the coloured uppercase event-type badge is gone from cards; the status pill (StatusPill) is the only chip on an event" },
  { id: "deleted-token", re: /var\(--color-brand-navy(?:-deep|-soft)?\)|var\(--color-brand-surface\)|var\(--color-(?:primary|secondary|accent|text-on-primary)\)/g,
    hint: "this token no longer exists (navy is now terracotta)" },
];

/**
 * Warnings are counted and listed with --warnings but never fail the run. They
 * mark a backlog, not drift: secondary lines still set in the muted colour at a
 * small size. Muted (#7A6F63) is for timestamps, placeholders and completed
 * items only; a helper sentence, date or count should be type-meta or
 * type-body (body-strong, 13px or 14px, weight 500).
 */
const WARNINGS = [
  { id: "muted-small-text", re: /text-(?:xs|\[1[0-3]px\])[^"`]*text-\[var\(--color-brand-muted\)\]|text-\[var\(--color-brand-muted\)\][^"`]*text-(?:xs|\[1[0-3]px\])/g,
    hint: "use type-meta (13px, body-strong) unless this is a timestamp, a placeholder or a completed item" },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const quiet = process.argv.includes("--quiet");
const showWarnings = process.argv.includes("--warnings");
const counts = Object.fromEntries(RULES.map((r) => [r.id, 0]));
const warned = Object.fromEntries(WARNINGS.map((r) => [r.id, 0]));
for (const scope of SCOPE) {
  let files = [];
  try { files = scope.endsWith(".tsx") ? [join(ROOT, scope)] : walk(join(ROOT, scope)); } catch { continue; }
  for (const file of files) {
    const rel = relative(ROOT, file);
    if (SKIP.some((s) => rel.startsWith(s))) continue;
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (line.includes("design-lint-ignore") || (i > 0 && lines[i - 1].includes("design-lint-ignore-next-line"))) return;
      for (const rule of RULES) {
        for (const m of line.matchAll(rule.re)) {
          counts[rule.id]++;
          if (!quiet) console.log(`${rel}:${i + 1}  ${rule.id}  ${m[0]}  (${rule.hint})`);
        }
      }
      for (const rule of WARNINGS) {
        for (const m of line.matchAll(rule.re)) {
          warned[rule.id]++;
          if (showWarnings && !quiet) console.log(`${rel}:${i + 1}  warning ${rule.id}  ${m[0]}  (${rule.hint})`);
        }
      }
    });
  }
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join("  ·  "));
const warnLine = Object.entries(warned).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("  ·  ");
if (warnLine) console.log(`warnings (do not fail the run; --warnings lists them): ${warnLine}`);
process.exit(total ? 1 : 0);
