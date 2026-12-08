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
| `--color-brand-chrome` | did not exist | `#F2EFE9` | New. The app frame: the sidebar and the top bar. No border between them, none under the top bar, none on the sidebar's right edge. Hover on frame elements is `--color-brand-ink` at 5%, because `--color-brand-hover` is too close to this colour to show. |
| `--color-brand-bg` | page background | `#FAFAF8` (value unchanged) | Role widened: it is also the colour of the content panel. |
| `--radius-panel` (`rounded-*-panel`) | did not exist | `20px` | New, the fifth radius step after field 10, menu 12, card 16 and sheet 24. Only the content panel's left corners use it. |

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

Unchanged: `shadow`, `half-pixel`, `raw-hex`, `small-terracotta-text`,
`extrabold`, `hand-made-button`, `hand-made-spinner`, `z-index`, `deleted-token`.
`radius` is unchanged except that its hint now names `rounded-panel`.

Added (all fail the run):

| Rule | Flags | Why |
|---|---|---|
| `font-smoothing` | `antialiased`, `subpixel-antialiased`, `font-smoothing` in dashboard code | Font smoothing is left to the browser. |
| `stat-label-uppercase` | `uppercase` on the same element as `type-stat-label` | Stat labels are sentence case. |
| `event-type-badge` | any use of `EventBadge` | The coloured uppercase event-type badge is gone from cards. |
| `chrome-literal` | the literal `#F2EFE9` in dashboard code | The frame colour is the `--color-brand-chrome` token. |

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

## 9. Top bar, account menu and sidebar footer (addition)

| What | Old | New |
|---|---|---|
| Top bar (`Topbar.tsx`) | White, bottom border, 56px minimum, breadcrumb on the left, bell, help icon and an avatar on phones | 60px, page background `--color-brand-bg`, no border, no title and no breadcrumb. Right side only: Notifications, Appearance, Account (40px icon buttons, `rounded-field`, hover `--color-brand-hover`). On a phone a menu button sits on the left. |
| Breadcrumb | In the top bar | Gone from the top bar. The event page header carries the one breadcrumb, "Events / name". Page titles are in each page's own header. |
| Notification dot | 6px dot, or a number badge from two unread | 8px terracotta dot with a 2px ring in the page colour. The count is in the button's aria-label. |
| Appearance menu (new) | n/a | 220px, `rounded-menu`, `shadow-menu`. Label (type-label), then Light, Dark, Match my device as 40px radio rows. Selected is terracotta-soft with terracotta-deep 700 text and a check. Only Light works; the others are disabled with a "Coming soon" note. `lib/theme.ts` `applyTheme` sets `data-theme` on `<html>`: the one place dark mode will hook in. |
| Account menu | 240px chip menu in the sidebar footer: name, Settings, Sign out | 380px menu from a 32px avatar in the top bar. Top block: 52px avatar, studio name (16px / 700), email (13px body-strong), WhatsApp number with the WhatsApp glyph and a Verified pill. Refer a Studio row with a 36px Refer button (only with a referral code). Plan and billing, Manage account (Settings > Studio identity), Sign out (keeps the running-upload confirm). |
| Menu behaviour | Each menu closed on its own rules | One hook (`topbar/useMenu.ts`): closes on Escape (focus returns to the button), an outside press and a route change; Tab stays inside; arrow keys move between items. |
| Phone menus | Popovers | Appearance and Account open as bottom sheets (`rounded-t-sheet`, `shadow-up`) under 640px. The new menu button opens a sheet with the sidebar's content. |
| Sidebar footer | Setup card, Refer link, plan meter, account chip | Setup card, plan meter with Get more, a 1px `--color-brand-divider` rule, then Refer a Studio, Settings and Help as full-width rows. No account chip. |
| Sidebar rows | 24px icons, 24px gap | One `NavRow` for the main nav and the footer: 40px, 20px icon, 14px label, `rounded-field`. Collapsed rail: footer rows are icon-only with tooltips; the setup card hides and the meter is the ring. |

## 10. App frame (addition 3, part A)

| What | Old | New |
|---|---|---|
| Frame | Sidebar and top bar were white and bordered, the page was the scroll area | Sidebar and top bar share `--color-brand-chrome`, with no border between them. Nothing scrolls on the frame. |
| Content panel | The page filled the window | One panel in `--color-brand-bg` with a 1px `--color-brand-border`, top-left and bottom-left corners `rounded-l-panel` (20px), inset 12px from the right and the bottom. The panel is the scroll container (`main` inside it). Cards inside keep white and their borders. |
| Collapsed rail | n/a | Same frame, same panel. |
| Under 640px | n/a | No inset, no radius, no border: the panel is full width and full height. The frame colour shows only in the mobile header. |

## 11. Single event page (addition 3, part B)

| What | Old | New |
|---|---|---|
| Event header (`EventPageHeader`) | White band with a bottom border | Sits on the panel background: no band, no border. Breadcrumb, cover, name, Live menu, meta line, Copy link, Share on WhatsApp, Upload. |
| Tab strip (`EventTabStrip`) | White, border above and below | On the panel, terracotta underline on a 1px `--color-brand-border` divider. Tab labels line up with the header text. Inactive count badges use `--color-brand-track`. |
| Media and Smart Selects | Folders rail and content edge to edge, rail on the page colour | One white card (`--color-brand-surface-raised`, `rounded-card`, 1px border, overflow hidden) 24px in from the panel edges from 640px up, full width on a phone. The rail is on the left inside the card with a 1px divider on its right. Access & sharing and Gallery design keep their layout on the panel. |
| Uploads left | A chip above the media header (`UsageChip`) | `UploadsMeter` at the bottom of the folders rail: "Uploads", "19,983 left", a 6px bar, and a "Get more" link when the event is nearly full (the photo cap's own rule, 90% used). Tapping the meter opens the same explanation panel as before. On a phone, which has no rail, it sits above the folder strip. The media header keeps "All media", the count line, Filter and Sort. |
| Expiry in the meta line | Danger red at 7 days or fewer | Warning colour, bold, always ("Archives in 11 days"). |

## 12. Quick actions on event cards (addition 3, part C)

| What | Old | New |
|---|---|---|
| Events card actions | Copy link, Share on WhatsApp, "···" with Archive | Three secondary buttons (36px, 13px/600, `rounded-field`) with equal shares of the row: Copy link, Link QR or See QR, Guests. Then a 36px "···" holding Share on WhatsApp and Archive. |
| Dashboard Recent events row | Copy link, Share on WhatsApp | The same three buttons right-aligned after the status block, then "···". |
| Under 640px | n/a | Icon plus a short label (Link, QR, Guests). The full label stays as the accessible name. |
| Link QR | Only on the event page ("Link a QR") | The dialog is one shared component (`LinkQrDialog`) used by the event page, cards and rows. Linking turns the button into See QR with no reload (`useQrByEvent`). A studio with no QR sees a primary "Create a QR" button. |
| See QR | n/a | Opens `/dashboard/reusable-qr?highlight=<qrId>`. The page scrolls that row into view, gives it a terracotta-soft fill and a 2px terracotta ring for about 2s (`.flash-highlight`), then removes the parameter. With reduced motion the highlight is still, with no fade. |
| Guests | n/a | Opens `?tab=access&section=guests`: the Access & sharing tab on its Guests view, scrolled to the heading, which is highlighted the same way. The event list has no guest count, so the label carries none. |
| By state | n/a | Live (including Awaiting photos): all three. Deactivated: Make it live again (its confirm) and Guests. Archived: Restore and Clear data as before, plus Guests. Expired: Guests only. |
| Analytics | n/a | `event_card_action` with `action` (`copy_link`, `link_qr`, `see_qr`, `guests`) and `surface` (`dashboard`, `events`). See `docs/ANALYTICS_EVENTS.md`. |

## 13. Follow-up fixes after review (Dec 2026)

| What | Old | New |
|---|---|---|
| Sidebar toggle | Beside the logo, so it moved between the collapsed and open rail | A 60px row of its own at the very top-left, at the same spot in both states. The logo sits on the row below: full logo open, icon only collapsed. |
| Sidebar footer | Help and Settings descenders clipped (`leading-none`), footer cut by `100vh` on short windows | Nav labels use `leading-5`, the rail is `100dvh`, and the footer keeps 16px below Help. |
| Live menu (`LivePill`) | Aligned to the pill's right edge, so it ran off the left of the panel once the pill moved left | Aligned to the pill's left edge, shifted left only as far as needed to stay 16px inside the window. |
| Media and Smart Selects space | Card 24px below the header, 12px of top padding in the media body | Card 16px below the header, tabs 12px, media body 16px. About 30px more room, so more of the grid shows. |
| Events grid | 2 columns from 640px, 3 from 1440px (screen width) | Columns follow the width the list has (container query): 2 from 540px, 3 from 780px. A collapsed rail at 1000px gets 3. |
| Narrow event cards | n/a | Under 360px a card shows the short labels (Link, QR, Guests) with no icons and lets the buttons size to their text, so three columns fit. |
| Photo tiles | Smart Selects had a bare download button at the bottom-right; the like count sat under the info icon | Every saved photo has the same "⋮" menu top-right in Media and Smart Selects: Download always, Set as cover photo only in Media (images), Delete only in Media. The like count moved to the bottom-right, clear of the info icon. |
| Photo info panel | Could run past the right edge for a tile in the last column | Measured as it opens: nudged left to stay 16px inside the page, and opened below the icon when there is no room above. |
