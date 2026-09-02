# Mobile OTP Auth, RBAC & Bypass Numbers — Implementation Guide

Covers Phase 4 of the backend: mobile-number login/signup by one-time code, the pluggable delivery-channel model (SMS now, WhatsApp later), admin-managed bypass numbers, and the admin panel.

**This supersedes the "Auth flow" section of `auth-and-wallet.md`.** `POST /api/auth/register` no longer exists, and `POST /api/auth/login` is now admin-only. Everything else in that guide — wallets, ledger, provider rates, seeding — still applies, with `phone` replacing `email` as the way you identify an account. This is a live contract; cross-check `/api-docs` if anything here looks stale.

## The identity model in one paragraph

`user` and `service_provider` accounts have **no password**. They are identified by phone number and authenticate by receiving a one-time code. `admin` accounts are the mirror image: email + password, no phone. This split is deliberate — an admin login that depends on SMS is unreachable exactly when SMS is broken, which is when you most need the admin panel.

Once you hold a token, nothing downstream changes: the same `Authorization: Bearer <token>` works on every existing endpoint and on the Socket.IO handshake, exactly as documented in `calling.md`.

## The flow

```
POST /api/auth/otp/request   { phone }                 → { challengeId, ... }
POST /api/auth/otp/verify    { challengeId, code }     → session  OR  signupToken
     ├── known number   → { isNewUser: false, token, user }        ← done
     └── unknown number → { isNewUser: true, signupToken, phone }
                            └── POST /api/auth/signup/complete
                                { signupToken, name, role }        → { token, user }
```

There is no separate "login" and "signup" entry point. You always start with `/otp/request`; the server tells you after verification whether an account exists. This is why the request step cannot tell you if a number is registered — see the security note below.

### 1. `POST /api/auth/otp/request`

No auth required.

| Field | Type | Required | Notes |
|---|---|---|---|
| `phone` | string | yes | E.164 (`+917869088589`) or a bare national number (`7869088589`), which is assumed Indian (+91). Spaces, dashes and parentheses are stripped. |
| `channel` | string | no | `sms` (default) or `whatsapp`. Only channels listed by `/otp/channels` are accepted. |

`200 OK`:

```json
{
  "phone": "+917869088589",
  "challengeId": "6a97b82d753015b02a4fc4c7",
  "channel": "sms",
  "expiresInSeconds": 300,
  "resendAvailableInSeconds": 60
}
```

Keep `challengeId` — every subsequent call needs it. `channel` is `null` when the number is a bypass number (nothing was sent).

Failures: `400` bad phone or unavailable channel · `429` more than 5 requests for that number in the last hour · `502` the provider rejected the send (nothing was delivered — show the user a real error, don't pretend it worked).

> **Do not use this endpoint to check whether a number is registered.** It returns exactly the same response shape for registered, unregistered, and bypass numbers, on purpose. Anything else would let anyone enumerate your entire user base from an unauthenticated endpoint.

### 2. `POST /api/auth/otp/verify`

| Field | Type | Notes |
|---|---|---|
| `challengeId` | string | from step 1 |
| `code` | string | what the user typed |

Returns **one of two shapes** — branch on `isNewUser`:

```jsonc
// existing account
{ "isNewUser": false, "token": "<jwt>", "user": { "id": "...", "phone": "+91...", "role": "user", ... } }

// new number
{ "isNewUser": true, "signupToken": "<short-lived jwt>", "phone": "+917869088589" }
```

A **`signupToken` is not a session token.** It proves control of a phone number and nothing more, expires in 15 minutes, and is rejected with `401` by every authenticated route. Don't store it as a session or put it in an `Authorization` header.

Failures: `401` wrong code (the message tells the user how many attempts remain; after 5 the challenge is dead and they must request a new one) · `400` expired or already used · `404` unknown `challengeId`.

### 3. `POST /api/auth/signup/complete`

| Field | Type | Required | Notes |
|---|---|---|---|
| `signupToken` | string | yes | from step 2 |
| `name` | string | yes | |
| `role` | string | yes | `user` or `service_provider`. `admin` is rejected — **there is no way to self-register as admin.** |
| `email` | string | no | Optional profile data only. It is *not* a credential and cannot be used to log in. |

`201 Created` → `{ token, user }`. A `Wallet` is provisioned, plus a `ServiceProviderProfile` if the role is `service_provider`. Returns `409` if the number got registered in the meantime.

## The WhatsApp fallback

The product requirement is a "didn't get it? send it on WhatsApp" button. Two things make that work correctly:

**One challenge, many deliveries.** `POST /api/auth/otp/resend { challengeId, channel }` re-sends the **same code** on a different channel. It does not issue a new one. This matters: if a delayed SMS arrives after the WhatsApp message, both carry the same digits, so the user cannot type a "wrong but recently valid" code. Expiry and attempt counters stay attached to the single challenge.

**Ask the server which channels exist.** `GET /api/auth/otp/channels` returns only channels that are actually configured and enabled:

```json
{ "channels": [{ "name": "sms", "label": "SMS" }], "default": "sms" }
```

Render fallback buttons from this list. Do not hardcode a WhatsApp button — **WhatsApp is currently disabled** (`OTP_WHATSAPP_ENABLED=false`) because the msg91 account has no WhatsApp Business Account or Meta-approved authentication template yet. Requesting a disabled channel returns `400`. When those are provisioned and the flag flipped, `whatsapp` appears in this list and your existing button starts working with no frontend change.

Resend also returns `429` inside the 60-second cooldown; use `resendAvailableInSeconds` to drive a countdown rather than letting the user hammer it.

## Bypass numbers (test / store-review accounts)

A bypass number accepts a **fixed OTP with no message sent at all**. They exist so App Store and Play Store reviewers, and demo accounts, can sign in without a real handset.

From the client's perspective nothing is special: call `/otp/request` as normal (`channel` comes back `null`), then `/otp/verify` with the fixed code. The account is **auto-created on first sign-in** using the role and name stored on the bypass entry, so a reviewer never sees the signup form — `isNewUser` is `false` even the very first time.

Operationally:

- Entries are managed by an admin at `/admin` or via `/api/admin/bypass-numbers`.
- Each entry carries its own `role`, so you can keep one reviewer account per role.
- Bypass numbers skip the hourly rate limit — a reviewer retrying can't lock themselves out.
- Every bypass sign-in is written to an audit log.
- `BYPASS_ENABLED=false` disables **every** entry at once regardless of database state. Use it if a code leaks. When the switch is off, a bypass number falls back to a normal random OTP over SMS.

## Admin

`POST /api/auth/login { email, password }` → `{ token, user }`. Admins only; a non-admin account is rejected with the same `401 invalid credentials` as a wrong password, so the endpoint reveals nothing about which emails exist.

The first admin cannot be created through the API. Set `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD`; on startup, if no admin exists, one is created. It is idempotent and does nothing once any admin is present.

Admin endpoints, all requiring an admin bearer token (`401` anonymous, `403` wrong role):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/bypass-numbers` | Also returns `bypassEnabled`, the kill-switch state. Codes come back in plaintext — an admin has to read them out to a reviewer. |
| POST | `/api/admin/bypass-numbers` | `{ phone, code, role, name, note?, isActive?, expiresAt? }`. Code must be 4–8 digits. |
| PATCH | `/api/admin/bypass-numbers/:id` | Phone is immutable; delete and recreate to change it. |
| DELETE | `/api/admin/bypass-numbers/:id` | |
| GET | `/api/admin/audit-logs?action=&limit=` | Bypass sign-ins and admin mutations. |

The panel itself is a single static page served at **`/admin`** — no build step, no framework. It signs in through the same `/api/auth/login` and drives the JSON API above.

## `GET /api/auth/me`

Returns the current account for any authenticated role. Useful on app start to decide whether a stored token is still good.

## What this means for existing clients

- `POST /api/auth/register` is **gone**. Use the OTP flow.
- `POST /api/auth/login` still exists but now only accepts admins.
- `user.email` may be `null`; `user.phone` is the stable identifier for non-admins.
- Seeding is now phone-first: `POST /api/seed/user` takes `phone` for `user`/`service_provider` (and `email` + `password` for `admin`), and `/api/seed/topup` accepts `phone` or `email`.
- Seeded accounts still sign in through the normal OTP flow — seeding does not hand you a token.
