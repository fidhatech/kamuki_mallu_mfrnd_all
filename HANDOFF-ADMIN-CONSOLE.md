# Handoff — admin console redesign + dashboard analytics: shipped and pushed

Last updated: 2026-09-14. Meant to be read cold, in a fresh session with no prior context.
This supersedes the earlier `HANDOFF-CREATOR-INSIGHTS.md` (deleted — everything in it is done,
reviewed, and folded into what's described below).

## State: committed and pushed, nothing pending review

Unlike the last handoff, there is **no uncommitted work to pick up**. Everything described
below is on `main` at `408d758` (pushed to `origin/main`). A fresh session should start by
reading the code, not by finishing something half-done.

```
git log --oneline -3
408d758 Add creator/user insights, admin console redesign, and dashboard analytics
16a10a6 Add gated onboarding wizard, admin content moderation, call history; fix S3 upload hang
df5151f chore: track the shadcn CLI lockfile and Framer DESIGN.md reference doc
```

Backend: 708/708 tests passing, `npm run lint` clean (from `backend/`).
Admin console: `npx tsc --noEmit` clean, `npx eslint .` clean (from `admin-console/`).
Everything below was also verified in a real headless-Chromium session (login → click through
every page) with zero console errors — see "How to spot-check" below if you want to redo that.

## What shipped this session

### Backend (`backend/`)

- **`GET /api/admin/creators`**: `sort=earnings|wallet` leaderboard (already existed from the
  prior session) now also takes `priceField` + `minPrice`/`maxPrice` — a range filter against
  one of the four `Pricing` fields (`audioPerMinute`/`videoPerMinute`/`chatPerMinute`/
  `subscriptionWeekly`). Lives in `moderationService.buildCreatorFilter`, shared by the cursor
  and leaderboard paths. 400s if `minPrice`/`maxPrice` is given without `priceField`, or if
  `minPrice > maxPrice`.
- **`GET /api/admin/users`**: `sort=spend` leaderboard (prior session) now also takes
  `minSpend`/`maxSpend`. Since spend is computed from the wallet ledger (not a field on
  `User`), these 400 unless `sort=spend` — there's no way to range-filter it on the plain
  cursor-paginated path without denormalising spend onto the user document, which nobody
  asked for.
- **`GET /api/admin/insights`** — new. Three things `/stats` and `/analytics` don't answer:
  - `kpis`: `avgRevenuePerLiveCreator`, `avgSpendPerPayingUser`, `contentTakedownRate` (a
    fraction, e.g. `0.05`, not `5`), `avgCallMinutes`, `avgChatMinutes` (the last two only
    average sessions that actually billed ≥1 minute — a missed call doesn't drag the figure
    toward zero).
  - `topEarnersToday`: up to 5 creators ranked by earnings in the last 24h — the "who's hot
    right now" complement to the all-time Creators leaderboard.
  - `hourlyActivity`: 24 zero-filled entries, combined call+chat volume bucketed by **UTC**
    hour of day over the last 7 days (`$hour` reads the stored instant directly — no
    per-viewer timezone adjustment, deliberately, for consistency across admins).
  - All three computed fresh on every call (`adminInsightsService.getInsights`) — cheap
    enough for a dashboard, not denormalised anywhere.
- **`GET /api/admin/audit-logs`**: each row now carries `actorName` — one batched `User` find
  keyed by the log rows' `actorId`s, falling back to email for an admin. `null` for a
  `bypass_login` row (no actor; `phone` already identifies who signed in).
- Tests: extended `backend/tests/adminInsightsApi.test.js` (price/spend range filters, the new
  insights endpoint) and `backend/tests/adminApi.test.js` (`actorName` resolution).

### Admin console (`admin-console/`)

**Architecture fix, not a feature**: `AuthedShell` (sidebar + session check) used to be
instantiated fresh inside every single `page.tsx`. Every navigation therefore unmounted and
remounted the whole shell **and** re-hit `GET /api/auth/me` — which is what read as "why does
every page switch feel like a full reload" despite this being a client-side SPA. Fixed by
moving `AuthedShell` into `app/layout.tsx` once; every page now exports just its own content
component. Verified: 6 client-side navigations → 0 additional `/api/auth/me` calls, and a
JS-injected DOM marker on the sidebar survives every navigation (proof it never remounts).
**If you add a new page, don't wrap it in `<AuthedShell>` — the layout already does.**

**New pages / surfaces**:
- `app/users/page.tsx` — new, in the nav. Every plain `user` account, Recent/Top-spenders
  toggle, a spend-range slider in a Filters popover.
- Creators page (`app/creators/page.tsx`) — sort control (Recent/Most subscribers/Top
  earners/Top wallets, the last two switching into leaderboard mode: rank column, a "Ranking ·
  top N by X" caption, no "Load more"), a Filters popover with Category/Language text filters
  plus the new price-range slider, and a `PricingCell` that replaces the old `a5 · v8 · c3 ·
  s49` shorthand with icon+tooltip pairs (Phone/Video/MessageCircle/Repeat).
- Creator detail page (`app/creators/[id]/page.tsx`) — new **Subscribers** tab (now the
  default tab): top-3 spend spotlight + full subscriber table with per-row expandable spend
  breakdown. Pricing/Access/Availability/Profile tabs rebuilt on shadcn's `Field`/`FieldGroup`
  primitives instead of ad hoc label+input divs. Tab bar itself rebuilt as an underline nav
  (single amber marker on the active tab) instead of a boxed segmented-control tray — that was
  `components/ui/tabs.tsx`'s already-scaffolded-but-unused `variant="line"`, finished off.
- Content page (`app/content/page.tsx`) — was a text-only table with no way to see the actual
  media (`"1 item(s)"`). Now a thumbnail grid + click-to-inspect dialog with a filmstrip for
  multi-media posts. Along the way, fixed a real bug in `components/ContentThumb.tsx`'s
  `ResolvedMedia`: it only ever rendered `<img>`, so a video post showed a broken-image icon —
  it now reads the resolved mime type and renders `<video controls>` when appropriate.
- Dashboard (`app/page.tsx`) — hero earnings card wrapped in `MagicCard` (pointer-tracking
  amber glow, gradient props overridden to `var(--ring)` — **never** leave MagicCard at its
  stock purple/pink defaults, they clash with this console's palette) plus a per-stream
  breakdown bar; a new "At a glance" KPI row (the 5 `/insights` KPIs, gold `Coins` icon on the
  two monetary ones); a new "Right now" section (top-earners list + an hourly heatmap bar
  strip, both `/insights`-backed); gradient-filled trend charts with inline dot-legends
  (recharts' own `<Legend>` isn't used — a hand-rolled legend matching the rest of the app's
  "colored dot + label" idiom instead); a genuinely live "Recent activity" feed — only rows
  the page hasn't shown before animate in (computed at fetch time in a ref, never during
  render — see the note on `react-hooks/refs` below if you touch this).
- Audit log (`app/audit-log/page.tsx`) — the 8-loose-button action filter became a `Select`;
  actions are humanized (`lib/auditLog.ts`'s `humanizeAction`, shared with the Dashboard's
  activity feed); actor shows the resolved name, not a raw ObjectId; `meta` renders as
  labelled chips (`key: value`, with any 24-char hex value shortened via `lib/format.ts`'s
  `shortenId`) instead of a raw `JSON.stringify` dump.
- Bypass numbers — lighter pass: create/edit dialogs rebuilt on `Field`/`FieldGroup`, empty
  state on the shared `Empty` primitive.

**New shared components/primitives** (reach for these before building a bespoke control):
- `components/Segmented.tsx` — a low-cardinality (≤3-4), always-visible, mutually-exclusive
  toggle. One pill-shaped tray, not N separate bordered buttons.
- `components/FilterPopover.tsx` — houses secondary/occasional filters behind one trigger with
  an active-count badge, so a toolbar's width never grows with the number of filter
  dimensions. Built on `components/ui/popover.tsx`.
- `components/RangeSlider.tsx` — a labelled dual-thumb range on `components/ui/slider.tsx`.
  Both edges are **open-ended**, not clamped: dragging the low thumb to the domain minimum (or
  the high thumb to the domain maximum) means "no bound on that side," not "filter to exactly
  that value" — callers translate that at the edges into `undefined` before calling the API.
- `components/SpendSignal.tsx` — `SpendBar` (a printed amber bar for a spend/earnings figure,
  scaled against the page's own max — not a SaaS sparkline), `rankClass` (leaderboard rank #1
  reads at higher weight than #50 — shared by every ranked surface), `LeaderboardCaption` (the
  "Ranking · top N by X" line that replaces "Load more" in leaderboard mode).
- `components/ui/{field,empty,popover,slider}.tsx` — hand-adapted to `@base-ui/react`, **not**
  the shadcn registry's stock versions, which pull in Radix (this console uses Base UI
  exclusively — Tabs/Dialog/Select/Menu/Sidebar all already were). `field.tsx`/`empty.tsx` have
  no framework dependency at all (just `cn`) so they installed clean via the shadcn CLI as-is;
  `popover.tsx`/`slider.tsx` were hand-written against `@base-ui/react/popover` and
  `@base-ui/react/slider` respectively, mirroring the existing `dropdown-menu.tsx`/
  `select.tsx` adaptation pattern (`Root`/`Trigger`/`Portal`/`Positioner`/`Popup`). **If you
  need another shadcn component, check `Dependencies` via the shadcn MCP first — if it says
  `radix-ui`, hand-adapt it the same way rather than installing as-is.**
- `lib/auditLog.ts` (`humanizeAction`, `KNOWN_ACTIONS`) and `lib/format.ts` (`relativeTime`,
  `shortenId`) — small shared formatters, used by both the Dashboard and the Audit log page.
  Add new audit actions to `lib/auditLog.ts`'s `ACTION_LABELS` map as they're introduced —
  unmapped ones fall back to a title-cased version of the raw string, so nothing breaks, it's
  just less polished until the map catches up.

**Terminology**: "credits" → "coins" everywhere in admin-console copy (the mobile app already
made this rename in an earlier session — this brings the admin console in line). A gold
`Coins` icon (lucide-react, colored `text-ring`) marks the headline monetary figures — the
Dashboard hero, the two monetary KPI tiles, the top-earners list, the Subscribers tab
spotlight. Deliberately **not** added to every table cell — the amber `SpendBar` already
carries that signal in dense tables; the icon is for the pages/panels not built around it.
`priceCredits`/`totalSpentCredits`/`creditsInCirculation` etc. are backend field names — those
were not renamed, only display copy was.

## Known gaps / things not done

- **Mobile (Flutter) Subscribers screen** — item C from the old handoff, never touched this
  session. `frontend/lib/views/creator_console/subscribers_view.dart` is still the bare list
  it always was; the backend (`GET /api/provider/me/subscribers`) has carried
  `timesSubscribed`/`totalSpentCredits`/`spendBreakdown`/`topSpenders` since the prior session
  and none of it is consumed on mobile yet. If picked up, use the `frontend-design` skill and
  mirror whatever visual treatment the admin console's Subscribers tab landed on (top-3
  spotlight + expandable per-row breakdown) — the ask, from the original brief, is that an
  admin looking at a creator's page and a creator looking at their own subscribers should
  recognizably be looking at the same idea.
- **Creators earnings/wallet leaderboard pool bias** — pre-existing, not introduced or fixed
  this session: `listCreatorsLeaderboard` (`adminInsightsService.js`) pulls an unordered pool
  of up to 500 `ServiceProviderProfile` docs before ranking by earnings/wallet, because neither
  field lives on that document (they're joined in from `Wallet`/`WalletTransaction`
  afterward). Past 500 creators matching the active filter, the leaderboard could miss a true
  top-earner outside that arbitrary pool. Fine at current scale; the code comment on
  `LEADERBOARD_CANDIDATE_POOL` flags it. (The equivalent `GET /api/admin/users?sort=spend`
  leaderboard does **not** have this problem — it aggregates the wallet ledger directly, no
  pool needed — see the comment on `listUsersLeaderboard` for why the two aren't symmetric.)
- **Three pre-existing untracked files, not mine, left alone**: `.github/workflows/
  deploy-backend.yml`, `backend/ecosystem.config.cjs`, `infra/deploy/`. These were already
  sitting in the working tree before this session started and look like in-progress deploy
  infra work. Not reviewed, not committed, not touched — that's a separate decision for
  whoever owns that work.

## How to spot-check the frontend quickly

Both dev servers were left running from this session (check before assuming you need to start
your own — `ps aux | grep -E "nodemon|next dev"`): backend on `:5000`, admin-console on
`:3002`. Admin login: `admin@fidha.local` / the literal value of `ADMIN_BOOTSTRAP_PASSWORD` in
`backend/.env` (at last check, that env var's value was literally the placeholder string
`<a-strong-password>` — never edited to a real secret — check the file yourself, don't assume
that's still true). A headless-Chromium session (`playwright`, installed to
`~/.cache/ms-playwright` this session, not a project dependency) was used throughout to catch
console errors and take screenshots — same approach works for verifying any further changes.
