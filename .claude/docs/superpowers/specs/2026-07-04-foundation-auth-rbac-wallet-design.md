# Phase 1: Foundation — Auth, RBAC, Wallet, Seed Tooling

Date: 2026-07-04
Status: Approved

## Context

Fidha is a dating-app-style platform where `user` accounts pay `service_provider` accounts for audio/video calls, billed per minute from a wallet. This is the first of three planned build phases:

1. **Foundation** (this spec) — accounts, auth, RBAC, wallet ledger, service-provider rate setting, and test-seeding tooling.
2. WebRTC signaling — WebSocket server, call session lifecycle (ring/accept/reject/hangup), offer/answer/ICE relay.
3. Per-minute billing engine — ties live call duration to wallet debit/credit; depends on both #1 and #2.

A separate Next.js app (`test-frontend`, not in this repo) will be used to exercise and debug this API manually; it is a consumer, not something this spec builds.

This phase exists to unblock #2 and #3: nothing about signaling or billing can be built or tested without accounts, roles, and a wallet balance to move.

## Goals

- Three roles — `admin`, `user`, `service_provider` — each account has exactly one, fixed at creation.
- Email + password login (no OAuth, no MFA — explicitly deferred for simplicity).
- A wallet per `user`/`service_provider` account, in abstract in-app credits (not real currency), backed by an append-only transaction ledger.
- Service providers can set their own per-minute call rate.
- A test-only seeding endpoint to create/update users and top up wallets by email, documented in Swagger, callable on demand.
- Schemas normalized and indexed for scale — no single document accumulating unrelated concerns.

## Non-goals (explicitly deferred)

- Real top-up/withdrawal flows (payment provider integration) — only test-seeded balances for now.
- Refresh tokens / token revocation — a single long-lived JWT is enough at this stage.
- Admin dashboard UI — admin role exists in the data model now, but no admin-only management endpoints beyond what RBAC needs to enforce.
- Multi-role accounts — one role per account only.

## Data models

All collections live under `backend/src/models/`. MongoDB via Mongoose, per existing scaffold.

### `User`

Core identity only — intentionally minimal so it doesn't accumulate role-specific or financial fields.

| Field | Type | Notes |
|---|---|---|
| `email` | String | unique index, lowercased, required |
| `passwordHash` | String | bcrypt, required, never serialized in responses |
| `name` | String | required |
| `role` | String enum (`admin`, `user`, `service_provider`) | indexed, required, immutable after creation |
| `createdAt` | Date | default now |

Indexes: `{ email: 1 }` unique, `{ role: 1 }`.

### `ServiceProviderProfile`

1:1 extension of `User`, only created for `service_provider` role. Kept separate so provider-specific fields (which will grow — availability, categories, ratings, etc. in later phases) never bloat the core `User` doc.

| Field | Type | Notes |
|---|---|---|
| `userId` | ObjectId ref `User` | unique index, required |
| `ratePerMinute` | Number (int, credits) | default 0 |
| `updatedAt` | Date | bumped on every rate change |

Indexes: `{ userId: 1 }` unique.

### `Wallet`

1:1 extension of `User`, created for `user` and `service_provider` roles (not `admin`). Holds a denormalized balance for fast reads; the ledger below is the source of truth.

| Field | Type | Notes |
|---|---|---|
| `userId` | ObjectId ref `User` | unique index, required |
| `balance` | Number (int, credits) | default 0, updated only via the wallet service alongside a ledger entry — never written directly by a route/controller |

Indexes: `{ userId: 1 }` unique.

### `WalletTransaction`

Append-only ledger. Every balance change is a row here; `Wallet.balance` is a cache derived from this history.

| Field | Type | Notes |
|---|---|---|
| `walletId` | ObjectId ref `Wallet` | indexed |
| `userId` | ObjectId ref `User` | indexed (avoids a join for "all transactions for this user") |
| `type` | String enum (`seed`, `topup`, `call_debit`, `call_credit`) | `withdrawal` added in a later phase |
| `amount` | Number (int, signed — positive for credit, negative for debit) | |
| `balanceAfter` | Number (int) | snapshot for audit/debugging without replaying the ledger |
| `reference` | String, optional | e.g. call ID once Phase 3 lands |
| `createdAt` | Date | default now |

Indexes: `{ walletId: 1, createdAt: -1 }` compound (ledger pagination per wallet), `{ userId: 1, createdAt: -1 }`.

**Write pattern:** all balance mutations go through one service function (`walletService.applyTransaction(userId, type, amount, reference?)`) that inserts the `WalletTransaction` and updates `Wallet.balance` together, so there is never a code path that updates one without the other.

## Auth

- `POST /api/auth/register` — `{ email, password, name, role }`. `role` restricted to `user` | `service_provider` (no self-service admin creation). Creates `User`, and a `Wallet` if role is `user`/`service_provider`, and a `ServiceProviderProfile` if role is `service_provider`.
- `POST /api/auth/login` — `{ email, password }` → `{ token }`. bcrypt compare against `passwordHash`; JWT signed with `JWT_SECRET` env var, 30-day expiry, payload `{ sub: userId, role }`.
- `passwordHash` is excluded from every response (Mongoose `select: false` or explicit projection).

### RBAC middleware (`src/middlewares/auth.js`)

- `requireAuth` — verifies `Authorization: Bearer <token>`, attaches `req.user = { id, role }`, else 401.
- `requireRole(...roles)` — 403 if `req.user.role` not in the allowed list. Composable after `requireAuth`.

## Service-provider rate

- `PATCH /api/provider/rate` — `requireAuth`, `requireRole('service_provider')`. Body `{ ratePerMinute }`. Upserts the caller's own `ServiceProviderProfile`; a provider can only ever modify their own rate (scoped by `req.user.id`, not a body/param userId).

## Seed & topup (test tooling)

Mounted in `src/routes/seed.route.js`, only registered in `index.js` when `NODE_ENV !== 'production'` — the router simply isn't attached in production, so these paths 404 rather than being reachable-but-blocked. No auth required, since it never exists outside dev/test environments.

- `POST /api/seed/user` — `{ email, password, name, role, ratePerMinute?, initialBalance? }`.
  - **Upsert by email**: if the user exists, update `name`/`role`/password (if provided)/`ratePerMinute` (if role is `service_provider`); if not, create fresh (including `Wallet`/`ServiceProviderProfile` as appropriate).
  - If `initialBalance` is provided, it is applied via `walletService.applyTransaction(userId, 'seed', initialBalance)` — additive through the ledger, never a raw overwrite of `Wallet.balance`. Calling seed repeatedly with `initialBalance` adds more each time; omit it to leave the wallet untouched.
- `POST /api/seed/topup` — `{ email, amount }`. Looks up user by email (404 if not found), applies `walletService.applyTransaction(userId, 'topup', amount)`.

Both endpoints get full `@swagger` JSDoc (matching the existing `hello.route.js` convention) so they're immediately callable from `/api-docs` — this is the explicit ask: a documented, on-demand way to seed test users and top up balances by email.

## Error handling

Reuses the existing global Express error handler in `src/index.js` (already logs via `appLogger` and hides stack traces outside `NODE_ENV=development`). New failure modes funnel into it as typed errors:

- 400 — validation failures (missing/invalid fields; e.g. bad `role` enum, negative `amount`)
- 401 — missing/invalid/expired JWT
- 403 — authenticated but wrong role, or acting outside own scope (e.g. non-owner rate change)
- 404 — seed/topup target email not found
- 409 — register with an email that already exists (register is NOT an upsert — only the seed endpoint upserts)

## Testing

- Jest unit tests for `walletService.applyTransaction` (balance math, ledger row shape) and `authService` (password hashing/verification, JWT issue/verify) — pure logic, no HTTP layer.
- Manual/integration verification via `/api-docs`: register → login → set rate (as provider) → seed/topup another user → inspect wallet balance. This is also how the `test-frontend` Next.js app will exercise the API once wired up.
- No WebRTC/call testing in this phase — nothing to test yet; that arrives in Phases 2–3.
