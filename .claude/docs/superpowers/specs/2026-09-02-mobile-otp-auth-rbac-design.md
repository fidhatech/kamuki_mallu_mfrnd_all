# Phase 4: Mobile OTP Auth, RBAC, and Bypass Registry

Date: 2026-09-02
Status: Approved

## Context

Phases 1–3 shipped email+password auth, WebRTC calling, and per-minute billing. This phase replaces the identity layer: `user` and `service_provider` accounts now authenticate **only** by mobile number + OTP, delivered via msg91. `admin` keeps email+password, because an admin login that depends on SMS is unreachable exactly when you need it (msg91 outage, DLT route failure).

Three subsystems arrive together:

1. **OTP auth** — a channel-agnostic challenge/verify flow, SMS today, WhatsApp as an additive adapter.
2. **Bypass registry** — admin-managed phone numbers with fixed OTPs that skip delivery entirely, for store review accounts and demos.
3. **Admin surface** — a static HTML page plus JSON APIs to manage the above.

The existing `requireAuth`/`requireRole` middleware, JWT shape, and socket auth are unchanged — everything downstream of "you have a token" keeps working as-is.

## Goals

- Phone + OTP is the sole credential for `user` and `service_provider`.
- One OTP challenge, many delivery attempts: "resend on WhatsApp" re-delivers the **same** code on a different channel.
- Adding a channel is additive — a new adapter file and a registry entry, with no change to `otpService`.
- Admin-managed bypass numbers, scoped per role, working in every environment, behind a global kill switch and fully audited.
- A first admin can exist in production (today: impossible — seed is dev-only).
- Abuse controls that survive a restart and don't assume a single process.
- Every endpoint documented with `@swagger` JSDoc, matching the existing convention.

## Non-goals (explicitly deferred)

- Real WhatsApp delivery. The adapter is written and wired, but this account has no WABA provisioned (verified: WhatsApp analytics show zero traffic ever, and no approved template exists). It ships disabled behind `OTP_WHATSAPP_ENABLED=false`.
- OTP for admin. Admin is email+password only.
- Refresh tokens / revocation — still a single long-lived JWT, per Phase 1.
- Redis-backed rate limiting. Counters are derived from `OtpChallenge` rows, which is multi-instance-safe without new infrastructure.
- Multi-role accounts, account merging, or changing a verified phone number.

## Identity model changes

### `User`

| Field | Before | After |
|---|---|---|
| `phone` | — | String, E.164, **required for `user`/`service_provider`**, unique (partial index), immutable |
| `email` | required, unique | **optional**, unique (partial index) — required for `admin` only |
| `passwordHash` | required | **optional** — required for `admin` only |
| `phoneVerifiedAt` | — | Date, set at signup completion |
| `role`, `name`, `createdAt` | unchanged | unchanged |

Role-conditional validation lives in the schema (`required: function () { ... }`), so an admin without a phone and a user without an email are both valid.

**Index migration (operational, not just schema).** `email` currently carries a plain `unique: true` index. MongoDB treats a missing field as `null`, and a non-sparse unique index permits only one `null` — so the second phone-only user would be rejected. Both `email` and `phone` therefore use **partial** indexes (`partialFilterExpression: { <field>: { $type: "string" } }`). The existing `email_1` index must be **dropped on any database that already has it**, including the deployed Render instance; Mongoose will not alter an existing index in place. A startup routine (`ensureIndexes`) drops the legacy index and builds the new ones, logging what it did.

### `OtpChallenge`

One row per challenge; the code is stored hashed, never in plaintext.

| Field | Type | Notes |
|---|---|---|
| `phone` | String, E.164 | indexed |
| `codeHash` | String | bcrypt; the plaintext code exists only in memory and in the delivered message |
| `attempts` | Number, default 0 | incremented per failed verify |
| `resendCount` | Number, default 0 | |
| `deliveries` | Array of `{ channel, provider, providerRequestId, status, error, sentAt }` | one entry per send; `[]` for bypass challenges |
| `isBypass` | Boolean, default false | true when resolved from the bypass registry — no delivery attempted |
| `consumedAt` | Date, optional | set on successful verify; a consumed challenge cannot be reused |
| `expiresAt` | Date | **TTL index** — Mongo reaps expired challenges automatically |
| `createdAt` | Date | indexed with `phone` for rate-limit counting |

### `BypassNumber`

| Field | Type | Notes |
|---|---|---|
| `phone` | String, E.164 | unique |
| `code` | String | the fixed OTP, stored in plaintext **by design** — an admin must be able to read it back to hand to a reviewer |
| `role` | enum `user` \| `service_provider` | the role auto-assigned if the account doesn't exist yet |
| `name` | String | name used when auto-creating the account |
| `note` | String, optional | e.g. "Play Store review — Sept build" |
| `isActive` | Boolean, default true | |
| `expiresAt` | Date, optional | null means no expiry |
| `createdBy` | ObjectId ref `User` | |

### `AuthAuditLog`

| Field | Type | Notes |
|---|---|---|
| `action` | enum | `bypass_login`, `bypass_created`, `bypass_updated`, `bypass_deleted`, `admin_login` |
| `actorId` | ObjectId ref `User`, optional | the admin who acted; null for a bypass login |
| `phone` | String, optional | subject of the action |
| `meta` | Mixed | small detail object |
| `ip` | String | |
| `createdAt` | Date | indexed descending |

## OTP subsystem (Approach A)

```
services/otp/
  otpService.js          issue / resend / verify orchestration
  codeGenerator.js       crypto.randomInt-based N-digit code
  channels/index.js      registry + availableChannels()
  channels/smsChannel.js
  channels/whatsappChannel.js
  providers/msg91.js     HTTP transport: sendSms(), sendWhatsApp()
```

**Channel interface** — every adapter exports exactly this:

```js
{ name: "sms", isEnabled(): boolean, async send({ to, code }): { providerRequestId } }
```

`otpService` only ever talks to the registry. It never imports msg91, never branches on channel name. Adding a channel is a new file plus one registry line; removing one is a deletion. `GET /api/auth/otp/channels` exposes `availableChannels()` so the client knows whether to render a "send on WhatsApp" button rather than hardcoding it.

**msg91 provider** is the only module that knows about authkeys, DLT template ids, sender IDs, or WABA template names. It is a thin HTTP client with no domain logic, which is what makes swapping providers a one-file change.

### Flow

1. `POST /api/auth/otp/request { phone, channel? }`
   - Normalize to E.164 (default region IN).
   - Enforce rate limits (below).
   - **Bypass check**: if `BYPASS_ENABLED` and an active, unexpired `BypassNumber` matches, create a challenge whose `codeHash` is the bypass code, set `isBypass: true`, and **skip delivery entirely**.
   - Otherwise generate a code, create the challenge, and send via the requested channel (default `sms`).
   - Response is **identical either way** — `{ challengeId, expiresInSeconds, resendAvailableInSeconds, channel }`. It deliberately does *not* say whether the number is registered; that would let anyone enumerate your user base from an unauthenticated endpoint.
2. `POST /api/auth/otp/resend { challengeId, channel }` — re-delivers the *same* code on the chosen channel, subject to cooldown and resend cap, appending a delivery record.
3. `POST /api/auth/otp/verify { challengeId, code }`
   - Wrong code → increment `attempts`, 401. At `OTP_MAX_ATTEMPTS` the challenge is consumed and dead.
   - Correct code → mark consumed, then:
     - **Known phone** → `{ token, user, isNewUser: false }`.
     - **Unknown phone, bypass challenge** → auto-create the account using the bypass entry's `role`/`name`, write a `bypass_login` audit row, return `{ token, user, isNewUser: false }`. A store reviewer must not be asked to complete a signup form.
     - **Unknown phone, normal challenge** → `{ signupToken, isNewUser: true }`, where `signupToken` is a JWT with `purpose: "signup"` and a 15-minute expiry, carrying the verified phone.
4. `POST /api/auth/signup/complete { signupToken, name, role, email? }` — creates `User` (+ `Wallet`, + `ServiceProviderProfile` when `service_provider`), sets `phoneVerifiedAt`, returns `{ token, user }`.

A `purpose`-scoped signup token matters: `requireAuth` must reject it, or a half-registered caller could hit authenticated endpoints. `verifyToken` therefore checks that `purpose` is absent for session tokens.

### Rate limiting

Counted from `OtpChallenge` rows, so limits hold across restarts and multiple instances without Redis:

- **Resend cooldown** — `OTP_RESEND_COOLDOWN_SECONDS` (default 60) since the last delivery on that challenge.
- **Per-phone hourly cap** — `OTP_MAX_PER_PHONE_PER_HOUR` (default 5) challenges created in the trailing hour.
- **Verify attempts** — `OTP_MAX_ATTEMPTS` (default 5) per challenge, then it's consumed.

All three return `429` except attempt exhaustion, which is `401` (the challenge is dead, not the caller rate-limited). Bypass numbers skip the hourly cap — a reviewer retrying repeatedly should never lock themselves out.

## Admin surface

**Bootstrap.** On startup, if `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` are both set and **no admin exists**, one is created and the event logged. Idempotent, and the only way to get an admin into production now that seeding is dev-only.

**Auth.** The existing `POST /api/auth/login` (email+password) survives, now restricted to `admin`. A non-admin with a password can't use it. All admin endpoints sit behind `requireAuth` + `requireRole('admin')`.

**Endpoints** — all under `/api/admin`, all Swagger-documented:

| Method | Path | Purpose |
|---|---|---|
| GET | `/bypass-numbers` | list, newest first |
| POST | `/bypass-numbers` | create |
| PATCH | `/bypass-numbers/:id` | update code / role / name / note / isActive / expiresAt |
| DELETE | `/bypass-numbers/:id` | remove |
| GET | `/audit-logs` | recent auth audit rows, filterable by action |

**Page.** A single self-contained `backend/public/admin/index.html` (no build step, no framework, no CDN), served at `/admin` by `express.static`. It logs in via `/api/auth/login`, holds the JWT in `sessionStorage`, and drives the JSON APIs above. It shows the kill-switch state so an admin isn't confused when entries exist but bypass is globally off.

## Error handling

Reuses `AppError` + the global handler. New codes: `400` invalid phone/payload, `401` bad or exhausted OTP, `403` non-admin on admin routes, `404` unknown challenge or bypass entry, `409` phone already registered at signup completion, `429` rate limited, `502` when msg91 rejects a send.

A delivery failure is surfaced honestly: if msg91 returns an error, the challenge still exists but the response is `502` with the provider's message, and the failed attempt is recorded in `deliveries`. Silently pretending an SMS was sent is the worst possible behavior here.

## Environment variables

Added to `.env.example` (this supersedes the Phase 2 note claiming `.env.example` is off-limits — the user has explicitly asked for it to be kept current):

```
MSG91_AUTH_KEY, MSG91_SMS_TEMPLATE_ID, MSG91_SENDER_ID
MSG91_WHATSAPP_TEMPLATE_NAME, MSG91_WHATSAPP_NUMBER
OTP_WHATSAPP_ENABLED=false
OTP_LENGTH=6, OTP_TTL_SECONDS=300, OTP_MAX_ATTEMPTS=5
OTP_RESEND_COOLDOWN_SECONDS=60, OTP_MAX_PER_PHONE_PER_HOUR=5
BYPASS_ENABLED=true
ADMIN_BOOTSTRAP_EMAIL, ADMIN_BOOTSTRAP_PASSWORD
```

## Testing

No test sends a real SMS. `providers/msg91.js` is mocked at the module boundary via `jest.unstable_mockModule`.

- `codeGenerator` — length and charset.
- `channels/index` — registry reports only enabled channels; WhatsApp absent when the flag is off.
- `otpService` — issue/verify happy path; wrong code increments attempts; exhausted attempts kill the challenge; expired challenge rejected; consumed challenge can't be reused; resend re-delivers the *same* code and appends a delivery; cooldown and hourly cap return 429.
- Bypass — active entry skips delivery entirely (provider mock never called); wrong bypass code still fails; inactive/expired entry falls through to normal delivery; `BYPASS_ENABLED=false` disables every entry; first bypass login auto-creates the account with the entry's role and writes an audit row.
- Signup — signup token completes registration and provisions `Wallet`/`ServiceProviderProfile`; a signup token is rejected by `requireAuth`; completing twice returns 409.
- Admin — every `/api/admin/*` route rejects anonymous (401) and non-admin (403) callers; CRUD round-trips; bootstrap creates exactly one admin and is idempotent.
- Existing suites must keep passing; `User` model tests are updated for the new identity rules.
