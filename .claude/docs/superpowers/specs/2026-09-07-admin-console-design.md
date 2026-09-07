# Admin Console — design

Date: 2026-09-07

## Why

The only admin UI today is `backend/public/admin/index.html`: a single static page,
deliberately kept that way (no build step, no framework), covering bypass numbers, audit
logs, creator/content takedown, and platform stats. It has no way to see a creator's live
call/chat status, earnings, or wallet balance, and no way for an admin to override a
creator's pricing, access rules, availability, or profile — those are creator-only today
(`PATCH /api/provider/me/*`).

This project adds:
1. A small backend admin API surface for reading richer per-creator state and overriding
   creator-set fields.
2. `admin-console/`, a new Next.js project — a proper, good-looking admin tool — that
   consumes it. The static page is untouched and keeps existing as the always-reachable
   fallback.

Out of scope: withdrawal/payout history. ROADMAP Phase 8 (payouts & KYC) hasn't started —
there is no payout model, gateway, or ledger to show. Revisit this project when Phase 8
lands.

## Backend

### New service: `backend/src/services/adminInsightsService.js`

Read-only cross-cutting admin views. Exports:

- `requireCreatorUser(creatorId)` — `requireObjectId`, then `User.findById`; throws
  `AppError(404, "creator not found")` if missing or `role !== "service_provider"`. Guards
  every new endpoint below against acting on a non-creator id.
- `getQuickStatus(creatorId)` — `{ online, inCall, inChat }`, computed purely from
  `presence.isOnline`, `callRegistry.findCallByUser`, `chatRegistry.findSessionsForUser`.
  No DB access — safe to call once per row of a paginated list.
- `getLiveStatus(creatorId)` — full detail. If `findCallByUser` returns an entry, resolve
  `Call.findById(callId)` and return `{ callId, callType, status, startedAt, minutesBilled,
  ratePerMinuteSnapshot, otherPartyId }` (the id that isn't `creatorId`). Same shape for chat
  via `findSessionsForUser` + `ChatSession.findById`. Returns
  `{ online, call: detail|null, chat: detail|null }`.
- `getCreatorEarnings(creatorId)` — thin wrapper around
  `providerProfileService.getEarnings(creatorId, { limit: 1 })`, returning just `{ balance,
  totals }` (drop the transaction page — the console shows totals, not a full ledger here).
- `getCreatorDetail(creatorId)` — the full admin detail payload. `requireCreatorUser`, then
  in parallel: `providerProfileService.getOwnProfile(creatorId)` (reused as-is — it already
  returns pricing/access/availability/verification/profile fields), `User.findById` for
  `phone`, `getCreatorEarnings`, `getLiveStatus`. Merges into one object plus `live:
  profile.verification.state === "approved"`.
- `listCreatorsEnriched({ cursor, limit, state })` — calls
  `moderationService.listCreators` unchanged, then batches one `Wallet.find({ userId: {
  $in: ids } })` and one `WalletTransaction.aggregate` (grouped by `{ userId, type }`,
  filtered to the four `*_credit` types, matching the shape `providerProfileService`
  already aggregates) across the page's ids, plus a synchronous `getQuickStatus` per row.
  Returns the same `{ creators, nextCursor }` shape with each creator row gaining
  `online`, `inCall`, `inChat`, `walletBalance`, `earningsTotal`.

### New service: `backend/src/services/adminOverrideService.js`

Write path. Imports `requireCreatorUser` from `adminInsightsService.js`. Exports one
function per concern, each `requireCreatorUser` then delegates to the existing
`providerProfileService` function with the target id in place of `req.user.id` — no
validation logic is duplicated:

- `overrideCreatorPricing(creatorId, body)` → `providerProfileService.updatePricing`
- `overrideCreatorAccess(creatorId, body)` → `providerProfileService.updateAccess`
- `overrideCreatorAvailability(creatorId, body)` → `providerProfileService.updateAvailability`
- `overrideCreatorProfile(creatorId, body)` → `providerProfileService.updateProfile`

Each returns the updated `serializeOwnProfile`-shaped profile (from `providerProfileService`,
already exported). Validation errors (negative/fractional price, bad access enum, bad
gender, under-18 DOB, etc.) surface unchanged from the existing functions.

### Audit

Add `"admin_override_creator"` to `AuthAuditLog.action`'s enum in
`backend/src/models/AuthAuditLog.js`.

Following the existing convention (`admin.controller.js` calls `audit()` itself, after the
service call succeeds — see `createBypassNumber`), each new PATCH controller calls:

```js
await audit({
  action: "admin_override_creator",
  actorId: req.user.id,
  meta: { creatorId: req.params.id, section: "pricing", fields: Object.keys(req.body) },
  ip: clientIp(req),
});
```

with `section` one of `pricing | access | availability | profile`.

### Routes (`backend/src/routes/admin.route.js`, all already under the router-wide
`requireAuth + requireRole("admin")`)

| Method | Path | Handler behavior |
|---|---|---|
| GET | `/creators/:id` | `adminInsightsService.getCreatorDetail` |
| GET | `/creators/:id/live-status` | `adminInsightsService.getLiveStatus` — cheap, meant to be polled |
| PATCH | `/creators/:id/pricing` | `adminOverrideService.overrideCreatorPricing` + audit |
| PATCH | `/creators/:id/access` | `adminOverrideService.overrideCreatorAccess` + audit |
| PATCH | `/creators/:id/availability` | `adminOverrideService.overrideCreatorAvailability` + audit |
| PATCH | `/creators/:id/profile` | `adminOverrideService.overrideCreatorProfile` + audit |

Existing `GET /creators` (list) changes its handler to call
`adminInsightsService.listCreatorsEnriched` instead of `moderationService.listCreators`
directly — additive response fields only, nothing existing removed.

Each new route gets a `@swagger` JSDoc block, matching the density and style already used
in this file (description of *why*, not just *what*, per existing blocks).

### Tests (TDD, failing-first)

New `backend/tests/adminInsightsApi.test.js` and `backend/tests/adminOverrideApi.test.js`
(mirroring the existing `adminApi.test.js` / `adminModerationApi.test.js` split — insights
vs. mutation). No transactions are involved in any of these, so the plain (non-replica-set)
test DB helper is sufficient. Cases:

- `requireCreatorUser` 404s for a non-existent id and for a `user`-role id, for every new
  endpoint.
- 403 for a non-admin caller, for every new endpoint (one representative test is enough
  given the router-wide guard, plus a couple of spot checks).
- `GET /creators/:id` returns the merged shape; balance and earnings totals match wallet
  transactions seeded in the test.
- `GET /creators/:id/live-status` reflects registry state: call
  `presence.markOnline`/`callRegistry.registerCall`/`chatRegistry.registerSession` directly
  in the test (same pattern the realtime suites already use), assert the response, then
  `clearAll()` each registry in `afterEach`.
- `GET /creators` list rows carry the new fields and they match the same seeded state.
- Each PATCH endpoint: happy path (profile actually updated), validation errors pass
  through unchanged from `providerProfileService`, and an `AuthAuditLog` row is written
  with the right `meta`.

## Frontend: `admin-console/`

New Next.js project at repo root, sibling to `backend/` and `test-frontend/`. Same stack as
`test-frontend`: Next 16, React 19, Tailwind 4, TypeScript, ESLint flat config. Built by
copying `test-frontend/` and stripping it down, not scaffolding from scratch — reuses
`lib/session.ts` as-is and the `lib/api.ts` request/pagination conventions.

**Removed entirely** (creator/user-facing or realtime-debugging, irrelevant to an admin
tool): `ChatPanel`, `ContentCard`, `ContentPanel`, `DiscoverPanel`, `EarningsPanel`,
`FeedPanel`, `ProfilePanel`, `WalletPanel`, `EventLog`, `LineRail`, `Workspace`,
`useSwitchboard.ts`, `upload.ts`.

**Kept and trimmed:**
- `lib/session.ts` — unchanged.
- `lib/api.ts` / `lib/types.ts` — trimmed to `login`, `me`, `viewUrl` (voice sample
  playback), the existing `/api/admin/*` calls, and the new insights/override calls.
- `AuthGate.tsx` — shrinks to admin-only email+password login; no OTP/signup paths exist
  for admin accounts.

**Component library:** shadcn/ui (MCP configured this session), used via its `sidebar`
component for the app shell instead of `test-frontend`'s tab rail — this is its own app, not
an embedded console. Pull in components as pages need them (button, input, label, card,
table, dialog, sheet, tabs, badge, switch, dropdown-menu, sonner, skeleton, avatar,
separator, form) rather than installing the whole registry up front.

**Design system and visual pass:** the `frontend-design:frontend-design` skill is invoked
during implementation, before pages are built out, to make deliberate typography/color/
layout choices (starting with the login page and the sidebar shell) rather than default
shadcn styling. This spec fixes *what* pages and data exist; the design skill decides *how
it looks*.

**Pages (App Router):**

| Route | Content |
|---|---|
| `/login` | Admin email+password login |
| `/` | Platform stats dashboard (from `GET /api/admin/stats`) as stat cards |
| `/creators` | List: live/suspended filter, search, per-row online/in-call/in-chat badges, earnings-to-date, wallet balance |
| `/creators/[id]` | Full detail: profile, verification + voice sample player, suspend/restore, live-status card (polls `/live-status` every ~5-8s), earnings/wallet section, and the pricing/access/availability/profile override forms |
| `/content` | List: live/taken-down filter, takedown/restore |
| `/bypass-numbers` | CRUD table against the existing bypass API |
| `/audit-log` | Read-only feed of `AuthAuditLog` rows, filterable by action |

**Ports/env:** `npm run dev -p 3002` (test-frontend uses 3001), `NEXT_PUBLIC_API_BASE_URL`
same convention as `test-frontend`.

**Testing bar:** matches `test-frontend` — no Jest suite (manual console, same as today);
`npm run lint` and `npx tsc --noEmit` / `npm run build` clean, verified by hand against a
running backend (same live end-to-end habit the last handoff used).

## Docs

- Add an `admin-console/` bullet to CLAUDE.md's repository-structure list.
- New `admin-console/README.md` mirroring `test-frontend/README.md`'s shape: how to run it,
  and a short script of what to click through to verify the override endpoints work
  end-to-end.
