# Admin Dashboard Revamp — design

Date: 2026-09-13

## Why

`admin-console/` is functionally complete (login, sidebar shell, dashboard, creators
list/detail with live status and override forms, content moderation, bypass numbers, audit
log) but visually unfinished: only the login page and theme tokens got a real design pass
("Station" — cool paper/slate-navy, IBM Plex, red reserved for destructive, amber as the
one signal color). Every other page is stock shadcn styling. See
`HANDOFF-ADMIN-DASHBOARD-REDESIGN.md` for the full prior state.

This project both finishes that visual pass and adds functionality the console doesn't have
today:

1. A full visual/UX revamp of every page, pivoting the design language from Station toward
   `.claude/DESIGN.md` (Framer's marketing-site system) reinterpreted for a dashboard —
   dark-canvas-first, pill-shaped controls, surface-lift card hierarchy, one gradient
   "spotlight" hero — plus curated Magic UI components for a modern, animated feel, kept
   restrained enough that a moderation/money tool still reads as precise and trustworthy.
2. Text search + structured filters on the creators and content list endpoints.
3. Bulk moderation actions (multi-select suspend/restore/takedown).
4. A new analytics endpoint powering earnings and activity time-series on the dashboard.

Per explicit direction, this ships as one combined spec and one implementation plan rather
than four sequenced sub-projects, even though the pieces are logically separable — the
design-system work lands first within that one plan so the three feature UIs are built
directly in the new visual language.

Out of scope: everything the original handoff already scoped out (no functional rewrite of
existing data-fetching/mutation/pagination/auth logic beyond the additions above), and no
payout/withdrawal UI (unchanged from the prior admin-console spec's own out-of-scope note).

## Visual design system — "Framer-Dashboard"

### Palette

Two proper themes, same token names shadcn already uses (`--background`, `--foreground`,
`--card`, `--primary`, etc. in `admin-console/app/globals.css`), so every component
inherits automatically:

- **Dark (default)** — near-black canvas (`--background`) at the same measured-safe
  lightness class as DESIGN.md's `{colors.canvas}` (~oklch L 0.15–0.18 range, checked against
  `getComputedStyle` the way the current `.dark` block already documents its own contrast
  checks — don't eyeball it). `--card` / popovers sit one lift up (`surface-1`), and a second
  lift (`surface-2`) is reserved for the featured/hero card and selected states —
  DESIGN.md's canvas → surface-1 → surface-2 hierarchy, ported as-is because it's a genuine
  token system, not marketing-specific.
- **Light** — a proper second mode (not DESIGN.md's territory — it documents dark-only), built
  by inverting the same lift logic: paper background, white/near-white cards, the same
  surface-step logic running the other direction. Keep WCAG contrast pairs checked the way
  the existing `.dark` block in `globals.css` already does (inline comments recording the
  measured ratio), for both new themes.
- **Semantic overlay (this console's own, DESIGN.md is silent here)** — red is reserved
  exclusively for destructive/suspended/taken-down state; one amber-family color is the only
  "needs attention" signal (focus ring, badges that mean "pending" or "live now"). This is
  Station's discipline, kept because it's a safety property specific to a moderation tool,
  not a Station-brand attachment.
- **Accent** — DESIGN.md's `{colors.accent-blue}` role (hyperlinks/focus/selection) is
  folded into the amber signal above rather than kept as a second chromatic accent —
  DESIGN.md itself warns against combining more than one chromatic accent ("Don't combine
  more than one chromatic accent"), and this console already has a reason to spend its one
  accent on amber (state signal) rather than blue (link color), since it has few in-body
  hyperlinks.
- **Gradient hero (signature, used once)** — the dashboard's top "total earnings" tile gets
  DESIGN.md's `{components.gradient-spotlight-card}` treatment (violet variant), the only
  gradient surface in the whole console. Every other "notable" card uses surface-lift +
  Magic UI's `border-beam` (see below), not a gradient fill.

### Typography

- **Headings** — swap IBM Plex Sans Condensed for **Geist** (`next/font/google`), DESIGN.md's
  own documented open-source substitute for GT Walsheim Medium; tightened negative letter-
  spacing scaled down for dashboard sizes (card titles, page headers, the one hero number —
  nowhere near 110px). If Geist isn't resolvable via `next/font/google` at implementation
  time, fall back to **Mona Sans** (DESIGN.md's other named substitute) rather than stalling
  on font choice.
- **Body** — keep **Inter Variable** (already `--font-plex-sans` swaps out, but Inter was
  already available as a fallback stack) with the OpenType character variants DESIGN.md
  documents (`cv05`, `cv11`, `ss03`, `ss07`) enabled — this is the one piece of DESIGN.md
  that ports over completely unchanged, brand-independent.
- **Mono** — unchanged (IBM Plex Mono is fine for the tabular/ledger-style figures already
  used for wallet/earnings/phone numbers throughout).

### Shape, spacing, elevation

- Radius scale adopts DESIGN.md's named steps where they make sense for dense UI: `xs` 4px
  (chips/badges), `md` 10px (inputs, list rows), `xl` 20px (cards), `pill` 100px (buttons,
  filter toggles, the one gradient hero card's outer shape stays `xxl` 30px per DESIGN.md).
  Buttons and filter/segment toggles move to pill shape system-wide (replacing the current
  default shadcn rounded-rect buttons) — this is DESIGN.md's most visible signature ("Compose
  every CTA as a pill... never as a bordered ghost button").
- Spacing scale adopts DESIGN.md's 5px-base increments (`xs` 8, `sm` 12, `md` 15, `lg` 20,
  `xl` 30) in place of Tailwind's default 4/8/16/24 scale, applied via the existing
  `@theme inline` block in `globals.css`.
- Elevation: surface-lift is the primary depth signal (per DESIGN.md's own principle);
  shadows stay minimal — a soft level-2 drop shadow only on floating/overlay surfaces
  (dialogs, dropdowns), not on every card.

### Magic UI components (curated, not decorative)

Installed via `npx shadcn@latest add <magicui-registry-url>` per component (Magic UI ships as
shadcn-compatible registry items); all but `dot-pattern` and `animated-theme-toggler` add a
single new npm dependency, **`motion`** (framer-motion's successor package) — added once,
shared by all of them:

| Component | Where | Why it fits (not just decoration) |
|---|---|---|
| `number-ticker` | Dashboard stat tiles, analytics summary numbers | Counts up to the live value instead of snapping — reads as "live data", not a static page; already-frequent value changes (8s poll) get a legible animated transition instead of a jarring swap. |
| `magic-card` | Dashboard stat tiles, creator detail summary cards | Cursor-follow spotlight + border highlight on hover — a premium-dashboard cue that costs nothing functionally, replaces plain `Card` hover states. |
| `border-beam` | The one gradient hero card; the "in call" / "in chat" live-status indicator on creator detail | A traveling light beam is a legible "this is live/active right now" signal — used only where something genuinely is live, not as generic flair. |
| `animated-list` | A new "recent activity" feed on the dashboard, sourced from the last N audit-log rows | Turns the audit log's existing data into a genuinely useful at-a-glance dashboard feature, not just a list restyle. |
| `blur-fade` | Row/card mount-in animation on list pages (creators, content, audit log) and dashboard tiles | Smooths the "just loaded/just filtered" transition instead of content popping in — most visible now that these lists gain search/filter/bulk controls that change result sets more often. |
| `animated-theme-toggler` | Replaces the current sun/moon `ThemeToggle` in `AppShell.tsx` | Direct upgrade of an existing control the user already has — animated clip-path transition instead of an instant swap. |
| `dot-pattern` | Subtle background texture behind the `AuthGate` letterhead panel and behind the gradient hero card | Restrained texture, not a moving background — keeps with "precise, trustworthy," used only in two spots. |

Explicitly **not** used: anything from the marketing/landing-page end of the Magic UI
catalog (`confetti`, `meteors`, `globe`, `sparkles-text`, `marquee`, `retro-grid`,
`icon-cloud`, etc.) — those read as playful/promotional, which contradicts this console's own
stated instinct ("should feel precise and trustworthy, not playful") even under a "modern and
attractive" mandate.

### Shell fix folded in

While rebuilding `AppShell.tsx`, fix the known sidebar collapsed/expanded state reset (the
`SidebarProvider` currently remounts per route navigation) using shadcn's own cookie-backed
persistence pattern for `SidebarProvider` — the handoff flagged this as a natural fix during
a shell rewrite, not a separate task.

## Backend: search & structured filters

`backend/src/services/moderationService.js` (`listCreators`) and its content equivalent gain
new optional query params, composed into the existing Mongo query *before* the existing
keyset-cursor logic in `utils/cursor.js` runs — cursor pagination itself is untouched.

- **Creators** (`GET /api/admin/creators`): adds `q` (case-insensitive regex against `name`,
  `displayName`, `phone`), `category`, `language` (both already indexed on
  `ServiceProviderProfile` — `{ languages: 1 }`, `{ categories: 1 }` — so these are cheap
  exact-match filters, not new indexes).
- **Content** (`GET /api/admin/content`): adds `q` (regex against `caption`), `visibility`
  (`public|subscribers|paid`).
- No new indexes for `q` — admin-scale collection sizes don't warrant a text index or Atlas
  Search for this; document as a known limitation if it's ever slow.
- Response shapes are unchanged (`{ creators/content, nextCursor }`); only the input query
  surface grows.

### Tests

Extend the existing `backend/tests/adminModerationApi.test.js` (or wherever `listCreators`/
content-listing is already covered) with cases per new param: `q` matches name/phone/caption
case-insensitively, `category`/`language`/`visibility` narrow correctly, and combining
filters with the existing `state` param and cursor pagination still returns correct pages
(a filtered + paginated query must not skip or duplicate rows across pages).

## Backend: bulk moderation actions

New endpoints under the existing `requireAuth + requireRole("admin")` router
(`backend/src/routes/admin.route.js`):

| Method | Path | Body | Behavior |
|---|---|---|---|
| POST | `/creators/bulk-suspend` | `{ ids: string[], reason: string }` | Loops the existing single-creator suspend service call per id |
| POST | `/creators/bulk-restore` | `{ ids: string[] }` | Loops the existing single-creator restore service call per id |
| POST | `/content/bulk-takedown` | `{ ids: string[], reason: string }` | Loops the existing single-post takedown service call per id |
| POST | `/content/bulk-restore` | `{ ids: string[] }` | Loops the existing single-post restore service call per id |

Each new endpoint reuses the existing single-item service functions (`moderationService`'s
suspend/restore/takedown) in a `Promise.allSettled` loop — no new transaction machinery,
since these are the same non-transactional field writes the single-item endpoints already
do. Response shape: `{ succeeded: string[], failed: { id: string, error: string }[] }` so a
partial failure (e.g. one bad id in a batch of 50) is visible to the caller rather than
silently swallowed or failing the whole batch.

### Audit

New `AuthAuditLog.action` enum values: `admin_bulk_suspend_creator`,
`admin_bulk_restore_creator`, `admin_bulk_takedown_content`, `admin_bulk_restore_content` —
one `audit()` call per batch (not per id), with `meta: { ids, succeeded, failed, reason? }`,
following the existing fire-and-forget `audit()` pattern in `auditService.js`.

### Tests

New cases in the same style as the existing single-item suspend/restore/takedown tests:
all-succeed, partial-failure (one bad id), empty-ids-array (400, not a silent no-op), and an
audit-log assertion that one batch row is written with the right `meta.ids`.

## Backend: analytics time-series

One new endpoint, `GET /api/admin/analytics?range=7d|30d|90d`
(`backend/src/services/moderationService.js` or a new sibling service — implementer's call
based on which reads more cohesively next to `getPlatformStats`), returning both series in
one payload so the dashboard's "Trends" section is a single request:

```
{
  range: "30d",
  earnings: [{ date: "2026-08-15", calls: N, chat: N, content: N, subscriptions: N }, ...],
  activity: [{ date: "2026-08-15", calls: N, chatSessions: N, signups: N }, ...]
}
```

- **Earnings series**: `WalletTransaction.aggregate`, grouped by day + `type` (the four
  `*_credit` types already summed in `getPlatformStats`), bucketed over the requested range.
- **Activity series**: `Call.aggregate` and `ChatSession.aggregate` grouped by day
  (`createdAt`), plus `User.aggregate` grouped by day (`createdAt`) filtered to
  non-admin roles for signups.
- **Known limitation, documented not solved**: `User` has no compound index on
  `role`+`createdAt` today, so the signups-by-day bucket is a collection scan filtered by
  role. Acceptable at admin-analytics call volumes (a handful of calls per dashboard
  session, not a hot path) — don't add a new index speculatively; revisit only if it's
  actually measured slow.

### Tests

New `backend/tests/adminAnalyticsApi.test.js`: seeds wallet transactions / calls / chat
sessions / users across a few distinct days, requests each `range` value, and asserts the
day-bucketing and per-type sums are correct. No transactions needed (read-only aggregation).

## Frontend: page-by-page

Every page keeps its existing data-fetching, mutation, pagination, and auth logic —
`admin-console/README.md`'s functional description of each route doesn't change. What
changes is markup/className/component composition, plus the three additive features below
wired into their respective pages.

- **`app/globals.css`** — new token values (palette, spacing, radius) per "Visual design
  system" above, for both `:root` and `.dark`.
- **`app/layout.tsx`** — Geist (or Mona Sans fallback) + Inter Variable font wiring in place
  of the current IBM Plex trio; `ThemeProvider`/`Toaster` wiring unchanged.
- **`components/AppShell.tsx`** — pill nav items, `animated-theme-toggler` replacing
  `ThemeToggle`, cookie-persisted sidebar collapse state.
- **`components/AuthGate.tsx`** — evolves the existing "letterhead" concept into the new
  palette/type, `dot-pattern` behind the card, pill-shaped submit button.
- **`app/page.tsx` (dashboard)** — "Overview" section (existing stat tiles, restyled,
  `number-ticker` + `magic-card` on each), one gradient hero tile for total earnings
  (`border-beam` + `dot-pattern`), a new "Trends" section with earnings/activity charts
  (**recharts** — new dependency, the standard shadcn charting pairing, not currently
  installed) sourced from the new `/api/admin/analytics` endpoint, and a "Recent activity"
  `animated-list` sourced from the last N audit-log rows.
- **`app/creators/page.tsx`** — search input + category/language filter dropdowns wired to
  the new query params, row-selection checkboxes + a bulk-action bar (reusing the existing
  suspend reason-dialog pattern for the whole selected batch), `blur-fade` row mount-in.
- **`app/creators/[id]/page.tsx`** — visual pass only for this iteration (profile, live-status,
  earnings/wallet cards, four override tabs) — dirty-field-tracking behavior, cursor-free
  detail fetch, and accessibility (label/`htmlFor` associations, labeled `Switch`es) are
  preserved exactly. `border-beam` on the live-status card only while a call/chat is
  actually active. While touching the Access tab, clarify the "subscribers only when on"
  double-negative `Switch` copy (the handoff's own deferred suggestion) without changing its
  underlying data shape.
- **`app/content/page.tsx`** — same search/filter/bulk/blur-fade treatment as creators list,
  scoped to content's own fields (`q`, `visibility`).
- **`app/bypass-numbers/page.tsx`, `app/audit-log/page.tsx`** — visual pass only; no new
  functionality planned for these two in this project.
- **`components/ui/*`** — shared primitive changes (button pill shape, card surface-lift
  variants, input/badge shape) land here once rather than per-page.

## New dependencies

- `motion` — required by `number-ticker`, `magic-card`, `border-beam`, `animated-list`,
  `blur-fade`.
- `recharts` — dashboard trend charts (shadcn's own charting components are a `recharts`
  wrapper; installing shadcn's `chart` component pulls this in).
- Font package/import changes in `layout.tsx` per the typography section above.

No backend dependency additions — all four backend additions (search/filter, bulk actions,
analytics) reuse existing Mongoose models and the existing `paginate()`/`audit()` utilities.

## Testing / verification

- Backend: new Jest suites per the three feature sections above, run via the existing
  `npm test` (no replica-set needed — none of these new endpoints move money or run in a
  transaction).
- Frontend: no Jest suite exists (unchanged project convention) — verification is
  `npm run lint && npx tsc --noEmit && npm run build`, plus a manual/browser check in both
  light and dark theme, covering: the redesigned shell/login/dashboard/lists/detail pages,
  search + filter narrowing results correctly, bulk-select + bulk-action end to end against
  a running backend, and the dashboard's Trends charts rendering real data.
- A live end-to-end pass against a running backend (real admin login, real suspend/restore/
  bulk-action/search against seeded data) remains the outstanding item the prior handoff
  already flagged — worth doing once this lands, using (and extending, for the new features)
  the script in `admin-console/README.md`.

## Known gaps

- Signups-by-day analytics does an unindexed role-filtered collection scan (see above) —
  acceptable now, revisit if it's measured slow.
- `q` text search uses regex, not a text index — fine at current admin data volumes.
- No new automated coverage for the visual/UX changes themselves (no visual regression
  tooling in this repo) — verification is lint/typecheck/build plus manual browser checks,
  consistent with how the rest of `admin-console/` has always been verified.
