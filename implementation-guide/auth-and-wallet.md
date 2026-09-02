# Auth, RBAC & Wallet — Implementation Guide

Covers Phase 1 ("Foundation") of the backend: accounts, JWT auth, role-based access control, the wallet ledger, service-provider rates, and dev-only seed/topup tooling. This is a live contract — cross-check `/api-docs` (Swagger UI, generated from route code) if anything here looks stale.

> **Superseded in part (Phase 4).** The "Auth flow" section below describes the original
> email + password registration and login. `POST /api/auth/register` no longer exists, and
> `POST /api/auth/login` is now **admin-only**. `user` and `service_provider` accounts sign in
> with a mobile number and OTP — see **[auth-otp.md](auth-otp.md)**. Everything else here
> (roles/RBAC, wallet ledger, provider rates, seeding) is still current, except that accounts
> are identified by `phone` rather than `email`.

See `implementation-guide/README.md` for base URL, running the server locally, CORS, and the general error-body shape.

## Auth flow

### Register

`POST /api/auth/register`

No auth required.

Request body:

| Field | Type | Required | Notes |
|---|---|---|---|
| `email` | string | yes | Any format accepted by the server; **lowercased before storing/matching** — `A@Test.com` and `a@test.com` are the same account. |
| `password` | string | yes | No minimum length enforced server-side. |
| `name` | string | yes | |
| `role` | string enum | yes | Must be `"user"` or `"service_provider"`. `"admin"` is rejected — **there is no way to self-register as admin**. |

Success — `201 Created`:

```json
{
  "user": {
    "id": "665f1a2b3c4d5e6f7a8b9c0d",
    "email": "a@test.com",
    "name": "A User",
    "role": "user"
  }
}
```

Side effects: creates the `User`; creates a `Wallet` (balance 0) for role `user` or `service_provider`; additionally creates a `ServiceProviderProfile` (`ratePerMinuteAudio` and `ratePerMinuteVideo` both 0) if role is `service_provider`. No token is returned from register — call login next.

Errors:

| Status | When |
|---|---|
| 400 | `role` is missing or not `user`/`service_provider` (e.g. `"admin"`, or an unrecognized string) |
| 409 | `email` (case-insensitive) already registered |

### Login

`POST /api/auth/login`

No auth required.

Request body:

| Field | Type | Required |
|---|---|---|
| `email` | string | yes |
| `password` | string | yes |

Success — `200 OK`:

```json
{
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "665f1a2b3c4d5e6f7a8b9c0d",
    "email": "a@test.com",
    "name": "A User",
    "role": "user"
  }
}
```

Errors:

| Status | When |
|---|---|
| 401 | Email not found, or password does not match. Both cases return the identical message `"invalid credentials"` — the API does not reveal whether the email exists. |

### Using the token

- Send it as `Authorization: Bearer <token>` on every request to a protected endpoint.
- Token payload: `{ sub: <userId>, role: <role>, iat, exp }`. Decode client-side only for display purposes if needed — never trust client-decoded claims for access control, the server re-verifies on every request.
- **Expiry: 30 days** from issuance. There is no refresh-token mechanism in this phase — once expired, the user must log in again to get a new token.
- Invalid signature, malformed token, or expired token: any protected endpoint returns `401` with message `"invalid or expired token"`.
- Missing header entirely, or header not in `Bearer <token>` form: `401` with message `"missing or invalid authorization header"`.
- There is no logout/token-revocation endpoint. Tokens are only invalidated by expiry.

## Role model

Three roles, fixed at account creation: `admin`, `user`, `service_provider`.

- One role per account, forever, via the public API. `/api/auth/register` only accepts `user` or `service_provider`. There is **no admin self-registration** and **no role-change endpoint** anywhere in the public API.
- Roles are enforced by `requireAuth` (validates the JWT, attaches `req.user = { id, role }`) followed by `requireRole(...roles)` on routes that need it. A request failing role check gets `403`, distinct from `401` for an unauthenticated request.
- `admin` exists in the data model (schema enum, seedable) but **no admin-only endpoints exist yet** in this phase — see "What's not built yet" below.
- The only way a role can change post-creation is via the dev-only `POST /api/seed/user` endpoint (see Seed section) — never through any endpoint reachable by a real user.

## Wallet model

- `balance` is an **abstract integer "credits" value**, not real currency. There is no currency symbol, no decimals, no exchange rate.
- One `Wallet` per `user`/`service_provider` account (created automatically at registration). `admin` accounts do **not** get a wallet.
- Backed by an append-only ledger (`WalletTransaction`): every balance change is a ledger row (`type`, signed `amount`, `balanceAfter` snapshot, optional `reference`). `Wallet.balance` is a cache derived from that ledger, always updated in the same operation as the ledger insert.
- **There is no direct "set balance" endpoint anywhere.** Balance can only move by going through the server-side wallet service, which is only reachable today via:
  - `POST /api/seed/user`'s `initialBalance` (dev only)
  - `POST /api/seed/topup` (dev only)
  - Nothing else in this phase debits or credits a wallet — no calling/billing flow exists yet (see "What's not built yet").
- **`POST /api/seed/topup` is the only way to add funds for testing right now.** There is no real payment/top-up flow.
- Ledger transaction `type` enum currently includes `seed`, `topup`, `call_debit`, `call_credit` — the latter two exist in the schema for future phases but nothing in this phase writes them yet.

The authenticated balance and recent ledger are readable at rest via `GET /api/wallet` (see below) — that's the canonical "my wallet" read for a logged-in `user`/`service_provider`. The `wallet.balance` field returned inline by `POST /api/seed/user` / `POST /api/seed/topup` responses is dev-only out-of-band tooling and is not required to observe a balance.

## Read wallet

`GET /api/wallet`

Auth: required (`requireAuth`), any role **that has a wallet** (`user` or `service_provider`). `admin` accounts have no wallet and get `404`.

No request parameters, no pagination.

Returns the caller's current balance plus their most recent ledger entries — always scoped internally by `req.user.id` from the JWT, so there is no way to read another user's wallet.

Success — `200 OK`:

```json
{
  "balance": 1200,
  "transactions": [
    {
      "id": "665f1a2b3c4d5e6f7a8b9c1e",
      "type": "topup",
      "amount": 500,
      "balanceAfter": 1200,
      "reference": null,
      "createdAt": "2026-07-04T12:34:56.000Z"
    }
  ]
}
```

| Field | Type | Notes |
|---|---|---|
| `balance` | number (integer credits) | Current `Wallet.balance` at request time. |
| `transactions` | array | Up to the **20 most recent** ledger entries, **newest first** (`createdAt` descending). Fewer than 20 (or empty) if the wallet has less history. |
| `transactions[].id` | string | The `WalletTransaction` id. |
| `transactions[].type` | string | One of `seed`, `topup`, `call_debit`, `call_credit`. |
| `transactions[].amount` | number (integer, signed) | Positive for credits, negative for debits. |
| `transactions[].balanceAfter` | number (integer credits) | Wallet balance snapshot immediately after this entry was applied. |
| `transactions[].reference` | string \| null | Optional reference (e.g. a `callId` for `call_debit`/`call_credit`); `null` when none. |
| `transactions[].createdAt` | string (ISO 8601) | When the entry was recorded. |

Errors:

| Status | When |
|---|---|
| 401 | Missing/invalid/expired token |
| 404 | The account has **no wallet** — i.e. an `admin` account (only `user`/`service_provider` accounts have a wallet). Message: `"wallet not found"`. |

## Service provider rate

`PATCH /api/provider/rate`

Auth: required. Role required: `service_provider` only (`admin` and `user` get `403`).

Rates are **split by call type**: a provider has a separate per-minute rate for audio calls and for video calls. Send whichever one(s) you want to change; the omitted field is left unchanged.

Request body:

| Field | Type | Required | Constraint |
|---|---|---|---|
| `ratePerMinuteAudio` | number | conditional | Must be a finite number `>= 0`. A rate of `0` is valid (free audio calls); negative or non-numeric is rejected. |
| `ratePerMinuteVideo` | number | conditional | Must be a finite number `>= 0`. A rate of `0` is valid (free video calls); negative or non-numeric is rejected. |

**At least one of `ratePerMinuteAudio` / `ratePerMinuteVideo` is required.** A body with neither is rejected `400`. Any field you omit keeps its current stored value; any field you send is validated and updated.

Success — `200 OK` (always returns **both** current rates, whichever you changed):

```json
{ "ratePerMinuteAudio": 15, "ratePerMinuteVideo": 25 }
```

This is always the caller's **own** profile — scoped internally by `req.user.id` from the JWT, not by any ID in the body or URL. There is no way to pass another provider's ID and change their rate; the endpoint has no such parameter at all. Calling it before any rate has ever been set upserts a fresh `ServiceProviderProfile` (the field you didn't send defaults to `0`).

Errors:

| Status | When |
|---|---|
| 400 | Neither `ratePerMinuteAudio` nor `ratePerMinuteVideo` provided; or a provided value is not a number, `NaN`/`Infinity`, or negative |
| 401 | Missing/invalid/expired token |
| 403 | Authenticated but role is not `service_provider` |

## Seed & topup endpoints (dev-only test tooling)

**These endpoints do not exist in production.** They are mounted in `backend/src/index.js` only when `process.env.NODE_ENV !== "production"`. In production the router is never attached — any request to `/api/seed/*` gets Express's default `404`, not a `403` or an error body. Do not build any production UI flow against these; they exist purely so a frontend/QA agent can create test accounts and fund wallets without a real payment flow. No authentication is required on these routes (trusted dev-only tooling).

### `POST /api/seed/user` — create or upsert a test user

Request body:

| Field | Type | Required | Notes |
|---|---|---|---|
| `email` | string | yes | Lowercased before matching/storing. |
| `password` | string | yes | Re-hashed and overwritten every call, even on an existing user. |
| `name` | string | yes | Overwritten every call. |
| `role` | string enum | yes | `admin`, `user`, or `service_provider` — **unlike register, admin is allowed here.** Overwritten every call — calling seed again with a different role on the same email changes that user's role. |
| `ratePerMinuteAudio` | number | no | Only meaningful when `role` is `service_provider`; defaults to `0` if omitted on first creation. |
| `ratePerMinuteVideo` | number | no | Only meaningful when `role` is `service_provider`; defaults to `0` if omitted on first creation. |
| `ratePerMinute` | number | no | **Legacy convenience** — sets **both** `ratePerMinuteAudio` and `ratePerMinuteVideo` to this value. If you also send a specific `ratePerMinuteAudio`/`ratePerMinuteVideo`, that specific field wins for that call type. Only meaningful when `role` is `service_provider`. |
| `initialBalance` | integer | no | Credits to add via the wallet ledger. Omit entirely to leave the wallet untouched on an existing user. |

**Upsert semantics (by email, case-insensitive):**
- If no user with that email exists: creates the `User`, a `Wallet` (for `user`/`service_provider` roles), and a `ServiceProviderProfile` (for `service_provider`) — returns `201`.
- If a user with that email already exists: updates `name`, `role`, and `password` (re-hashed) in place — returns `200`. No new documents are created for the identity itself.
- **`initialBalance` is additive through the ledger every time, never an overwrite.** Calling with `{ "initialBalance": 1000 }` twice against the same email yields a final balance of **2000**, not 1000 — each call inserts a new `seed`-type ledger row and increments `Wallet.balance` by that amount. Omitting `initialBalance` on a repeat call leaves the existing balance untouched (no zero-amount transaction is recorded).
- `admin` role never gets a `Wallet` or `ServiceProviderProfile`, regardless of any rate field / `initialBalance` being passed — those fields are silently ignored for `admin`.

Success response shape (`200` or `201`, same shape either way):

```json
{
  "user": {
    "id": "665f1a2b3c4d5e6f7a8b9c0d",
    "email": "seeded@test.com",
    "name": "Seeded User",
    "role": "user"
  },
  "wallet": { "balance": 1000 }
}
```

`wallet` is `null` when `role` is `admin` (no wallet exists for that role).

Errors:

| Status | When |
|---|---|
| 400 | Any of `email`/`password`/`name`/`role` missing; `role` not one of `admin`/`user`/`service_provider`; `initialBalance` provided but not an integer |

### `POST /api/seed/topup` — top up an existing user's wallet by email

Request body:

| Field | Type | Required | Constraint |
|---|---|---|---|
| `email` | string | yes | Lowercased before lookup. Must belong to an **existing** user. |
| `amount` | integer | yes | Non-zero integer. Despite the Swagger description saying "positive integer", the underlying wallet service only rejects zero and non-integers — a negative integer is technically accepted here as a debit if the wallet has sufficient balance, but this endpoint is documented and intended for topping up (adding funds); don't rely on debit behavior through this route. |

Success — `200 OK`:

```json
{
  "user": { "id": "665f1a2b3c4d5e6f7a8b9c0d", "email": "seeded@test.com" },
  "wallet": { "balance": 2500 },
  "transaction": {
    "id": "665f1a2b3c4d5e6f7a8b9c1e",
    "type": "topup",
    "amount": 500,
    "balanceAfter": 2500
  }
}
```

Errors:

| Status | When |
|---|---|
| 400 | `email` missing, or `amount` missing/not an integer/zero |
| 404 | No user exists with that email (this endpoint never creates a user — use `/api/seed/user` first) |

## Status code reference across these endpoints

| Status | Meaning here |
|---|---|
| 200 | Success — read or update (login, rate update, existing-user seed upsert, topup) |
| 201 | Success — new resource created (register, first-time seed user) |
| 400 | Request validation failed (bad/missing field, bad enum value, non-integer amount, negative rate, zero amount) |
| 401 | No/invalid/expired JWT — applies to `requireAuth`-protected routes (e.g. `/api/provider/rate`, `GET /api/wallet`), and to login with wrong credentials |
| 403 | Authenticated, but the caller's role isn't allowed on this route (RBAC failure) |
| 404 | Referenced resource not found — `/api/seed/topup` with an unknown email, or `GET /api/wallet` for an account with no wallet (an `admin`) |
| 409 | Conflict — register with an email that's already taken (register never upserts; only seed does) |
| 422 | Reserved for "insufficient balance" inside `walletService.applyTransaction` (a debit that would take balance negative). **Not reachable from any route in this phase** — nothing in Phase 1 debits a wallet through an HTTP endpoint. It will start appearing once the billing engine (Phase 3) adds a debit-triggering endpoint. Don't build error handling for it yet against a real route, but don't be surprised if it appears later without a doc update lag. |
| 500 | Unhandled server error (e.g. missing `JWT_SECRET` env var, DB failure) |

Error response body shape (all non-2xx responses):

```json
{ "error": { "message": "human-readable message", "stack": "... (development only)" } }
```

`stack` is only present when the backend runs with `NODE_ENV=development` — never parse or rely on it.

## Gotchas worth knowing

- **Email is always lowercased server-side** before storage and before every lookup (register, login, seed user, seed topup). `Foo@Bar.com` and `foo@bar.com` refer to the same account everywhere. Don't lowercase client-side and assume the server won't — it will anyway, but sending mixed case is safe.
- **`passwordHash` is never returned** in any response from any endpoint (register, login, or seed) — the schema marks it `select: false` and controllers only ever project safe fields (`id`, `email`, `name`, `role`). Never expect a password or hash field in a response body.
- **No PATCH/PUT on the user identity** — there's no endpoint for a logged-in user to change their own name, email, or password in this phase.
- **No "get current user" / `/me` endpoint** — after login, the frontend must hold onto the `user` object returned by the login response itself (or decode the JWT payload for `id`/`role`) since there is nowhere to re-fetch it.
- **Rate can be zero** — `ratePerMinuteAudio: 0` / `ratePerMinuteVideo: 0` is a valid, accepted value (means free for that call type), not treated as "unset."
- **Seed role changes are real** — calling `/api/seed/user` on an existing email with a different `role` actually changes that user's role in the DB. This is fine for test tooching but don't call it against an email a real test session is depending on having a stable role.
- **`initialBalance: 0` or omitted are different from a positive value** but both result in "no seed transaction recorded" — `0` is falsy so the `if (initialBalance)` check in the controller skips creating a ledger row even though `0` passed `Number.isInteger` validation. Practically: passing `0` behaves identically to omitting the field.

## What's NOT built yet

Do not build frontend flows that assume these exist — none of them are implemented in Phase 1:

- **Calling / WebRTC** — no signaling server, no call session lifecycle (ring/accept/reject/hangup), no offer/answer/ICE relay. Planned for Phase 2.
- **Per-minute billing** — no automatic wallet debit/credit tied to call duration. `call_debit`/`call_credit` exist only as ledger `type` enum values reserved for Phase 3; nothing writes them yet.
- **Real payment top-up or withdrawal** — no payment provider integration. `POST /api/seed/topup` (dev-only, disabled in production) is the only way to add funds right now.
- **Refresh tokens / token revocation / logout** — a single 30-day JWT is the entire session model. No refresh endpoint, no server-side session invalidation.
- **Admin dashboard endpoints** — the `admin` role exists in the schema and is seedable via `/api/seed/user`, but no admin-only management routes exist (no user list, no manual balance adjustment, no moderation).
- **Profile fields beyond rate** — `ServiceProviderProfile` only has `ratePerMinuteAudio` and `ratePerMinuteVideo` today; no bio, photos, availability, categories, or ratings yet.
- **OAuth / MFA / password reset** — email+password only, no forgot-password flow.
