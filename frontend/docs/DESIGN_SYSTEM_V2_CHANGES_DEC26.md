# Design System v2: changes from the December 2026 dashboard redesign

The repo is the source of truth for these values. This list is for updating the
Design System v2 reference, which lives outside the repo. Every entry gives the
old value and the new one. Source: `app/globals.css`, `app/layout.tsx`,
`lib/event-status.ts`, `components/ui/*`, `scripts/design-lint.mjs`.

## 1. Tokens

| Token | Old | New | Notes |
|---|---|---|---|
| `--color-brand-body-strong` | did not exist | `#4A4038` | New. 10:1 on white, 7:1 or better on the page canvas `#FAFAF8`. For secondary lines: dates, photo counts, status text, helper sentences, every sentence under a title. |
| `--color-brand-muted` | `#7A6F63`, used for meta and helper text | `#7A6F63` (value unchanged) | Role narrowed. Muted is now only for timestamps, placeholders and completed (struck-through) items. It is still 4.5:1 or better on white and canvas, but too faint to read a sentence in. |
| `--color-brand-body` | `#5C5248`, "body copy tier" | `#5C5248` (value unchanged) | Role narrowed to section labels (`.type-label`) and form labels. Sentences use body-strong. |
| `--color-brand-ink` | `#2A2218` | unchanged | Now used for every name and title. |
| `--color-brand-terracotta` | `#C25A3A` | unchanged | Primary buttons keep 10px radius (`rounded-field`). |

Text hierarchy (checked in `lib/type-tiers.test.ts`): ink is darker than
body-strong, body-strong darker than body, body darker than muted.

## 2. Global text behaviour

| What | Old | New |
|---|---|---|
| Font smoothing | `antialiased` on `<html>` in `app/layout.tsx` | Removed. The browser default applies. Nothing in the CSS sets `font-smoothing`. |
| Base font weight in the dashboard | 400 | 500, set by `.dash-root, body:has(.dash-root)` in `globals.css`. `.dash-root` is on the dashboard shell (`app/(dashboard)/dashboard/layout.tsx`). The `body:has(...)` half reaches dialogs and menus that portal out to `<body>`. Guest gallery pages have no `.dash-root`, so they keep 400. |
| Dashboard top bar on `/dashboard` | Showed a "Dashboard" breadcrumb | Shows none. The page's own H1 says "Dashboard". The bell and help icons stay. |

## 3. Type classes (`app/globals.css`)

| Class | Old | New |
|---|---|---|
| `.type-title` | did not exist (names were 14px / 600) | 16px / 700, line-height 1.35, ink. For every name and title. |
| `.type-body` | 13px, `--color-brand-body` | 14px / 500, line-height 1.5, body-strong. |
| `.type-meta` | 12px, muted | 13px / 500, line-height 1.45, body-strong. |
| `.type-muted` | did not exist | 12px / 500, line-height 1.45, muted. The only tier that keeps muted. |
| `.type-label` | 11px / 600, uppercase, 0.1em, muted | 12px / 700, uppercase, 0.1em, body (`#5C5248`). |
| `.type-stat-label` | did not exist (stat labels were 11px uppercase, muted) | 14px / 600, line-height 1.3, ink, sentence case. |
| `.type-stat` | did not exist (stat numbers were 24px / 700) | 34px / 700, line-height 1.1, letter-spacing -0.02em, tabular numbers, ink. |
| `.type-page-title` | did not exist (page titles were 24px / 700) | 28px / 700, line-height 1.2, letter-spacing -0.015em, ink. |

Role sizes, as the brief's table gives them:

| Role | Old | New |
|---|---|---|
| Event or item name | 14px / 600 | 16px / 700, ink (`.type-title`) |
| Secondary line | 12px / 400 / muted | 13px / 500 / body-strong (`.type-meta`) |
| Body sentence | 13px / body | 14px / 500 / body-strong (`.type-body`) |
| Section label | 11px / 600 / muted, uppercase | 12px / 700 / body, uppercase, 0.1em (`.type-label`) |
| Stat label | 11px uppercase / muted | 14px / 600 / ink, sentence case (`.type-stat-label`) |
| Stat number | 24px / 700 | 34px / 700, -0.02em, tabular (`.type-stat`) |
| Page title | 24px / 700 | 28px / 700, -0.015em (`.type-page-title`) |

Where the text fix has reached: the dashboard home, sidebar, Events, event page,
Reusable QR and Settings. About 139 small muted lines elsewhere are not yet
moved (see the `muted-small-text` warning in section 6).

## 4. Components

New:

| Component | What it is |
|---|---|
| `components/dashboard/StatusPill.tsx` | The one status chip: Live, Deactivated, Archived, Expired. Fully rounded, 12px / 700, 6px dot, hairline border. `onCover` puts it on white over a photo. Colours come from `EVENT_STATUS_PILL`. |
| `components/ui/ActionMenu.tsx` | The "···" button and its menu. `items` carry label, icon, `danger`, `disabled`; `placement` above or below; `size` matches the buttons beside it. Used by the event card and the QR rows. |
| `components/ui/LogoUploadRow.tsx` | Compact logo row: 72px preview, title, helper, Replace or Upload under them. `onDark` draws the preview on a dark tile; `dashedWhenEmpty` gives the empty optional row a dashed border. |
| `components/dashboard/Sidebar.tsx` `FinishSetupCard` | "N of M" with a progress bar and the open steps as links. Hidden when complete or collapsed. Steps come from `lib/setup-progress.ts`. |
| `app/(dashboard)/dashboard/events/[booking_id]/EventPageHeader.tsx` | The event page header: cover thumbnail, 26px / 700 name, status, edit, meta line, Copy link, Share on WhatsApp, Upload. |
| `components/dashboard/reusable-qr/QrRow.tsx`, `QrRowSkeleton.tsx` | One QR as a row of a bordered card (replace `QrCard` and `QrCardSkeleton`). |

Changed:

| Component | Old | New |
|---|---|---|
| Event card (`EventCard.tsx`) | Coloured uppercase event-type badge, location in the meta line, Archive as a small icon on the cover | No event-type badge. 168px cover with the status pill on it, meta line, stats line, expiry line, Copy link and Share on WhatsApp, Archive in the "···" menu. Dashed "Upload photos" area when there are no photos. |
| Event statuses (`lib/event-status.ts`) | `live`, `deactivated`, `archived`, `expired`, `draft` | `draft` removed (an `unpublished` row reads as live). `isAwaitingPhotos(row)` added: a label on a live event, never a status. Archived dot is muted (was warning). `EVENT_STATUS_PILL` added. |
| Verified field action (Settings) | "Update" link, 12px | "Change" link, 13px / 700, terracotta-deep. Pill is 12px / 700 (was 11px / 600). |
| Settings nav labels | "Watermark Presets", "Google Reviews", "Social Links", "Studio Identity", "Plan & Billing", "Custom Domain", heading "Your Account" | Sentence case: "Watermark presets", "Google reviews", "Social links", "Studio identity", "Plan and billing", "Custom domain", "Your account". |
| Reusable QR page | Eyebrow, two-line headline, "Generate new QR", full-width cards | H1 "Reusable QR" with one line under it, "New QR" (only filled button), one bordered card of rows. |
| Event page sort and origin menus | Hand-made triggers | `buttonClass({ variant: "secondary", size: "sm" })`. |

Removed:

| Component | Why |
|---|---|
| `components/dashboard/EventBadge.tsx` | The coloured uppercase event-type badge (`TONES` for Wedding, Birthday, Anniversary, Pre-wedding, Engagement, Corporate, Sports; 11px / 600, uppercase, 0.1em). The event type is in the meta line as plain text. |
| `QrCard.tsx`, `QrCardSkeleton.tsx` | Replaced by the row versions. |

## 5. Rules for copy

- Sentence case for headings, buttons, nav labels and stat labels. Uppercase is
  only for section labels (`.type-label`).
- No em dashes, no emoji, plain words.
- No short coloured dash or line before a heading or eyebrow label.
- Never put a number from a mockup into code. Every figure comes from data.

## 6. `npm run lint:design` rules

Unchanged: `radius`, `shadow`, `half-pixel`, `raw-hex`, `small-terracotta-text`,
`extrabold`, `hand-made-button`, `hand-made-spinner`, `z-index`, `deleted-token`.

Added (all fail the run):

| Rule | Flags | Why |
|---|---|---|
| `font-smoothing` | `antialiased`, `subpixel-antialiased`, `font-smoothing` in dashboard code | Font smoothing is left to the browser. |
| `stat-label-uppercase` | `uppercase` on the same element as `type-stat-label` | Stat labels are sentence case. |
| `event-type-badge` | any use of `EventBadge` | The coloured uppercase event-type badge is gone from cards. |

Added (warning only, never fails; list with `npm run lint:design -- --warnings`):

| Rule | Flags | Why |
|---|---|---|
| `muted-small-text` | a small size (`text-xs`, `text-[10px]` to `text-[13px]`) with the muted colour on the same element | Helper sentences, dates and counts should be `type-meta`. About 139 remain outside the screens the redesign covered. Timestamps, placeholders and completed items are allowed to stay muted. |

## 7. Tests that pin these values

`lib/type-tiers.test.ts` reads `globals.css` and `layout.tsx` and checks: body,
body-strong and muted contrast on white and canvas; body-strong is `#4A4038`;
the existing token values did not change; every `.type-*` class has the size,
weight, tracking and colour above; muted survives only in `.type-muted`; no
`antialiased` in `layout.tsx` and no `font-smoothing` in the CSS; 500 is the base
weight inside `.dash-root` and the plain `body` rule keeps 400.

`lib/qr-color.test.ts` covers `qrName` (Dark `#2A2218`, Terracotta `#C25A3A`,
Brown `#8A5A2E`, else "QR n" by creation order).

## 8. Open items for the design system

- **Success on success-soft is 4.49:1**, a hair under the 4.5:1 AA mark. It is the
  Live pill and the Verified pill (12px / 700). The tokens (`--color-brand-success`
  `#2E7D52`, `--color-brand-success-soft` `#E8F5EE`) were not changed because the
  redesign did not ask for it. Darkening the success text a step, to about `#2B7A4F`,
  would clear the mark. Every other status pair clears it: warning on warning-soft
  4.58, danger on danger-soft 4.76, terracotta-deep on terracotta-soft 4.99.
- **About 139 small muted lines** outside the redesigned screens (domain page,
  billing, watermarks and others) still use muted for helper text. They show up as
  the `muted-small-text` warning.
