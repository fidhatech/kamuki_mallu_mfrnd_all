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

## Google and Apple sign-in (the other ways in)

```
Google account picker → Firebase Auth signInWithCredential → Firebase ID token
POST /api/auth/google        { idToken }               → session  OR  signupToken
     ├── known Google account   → { isNewUser: false, token, user }     ← done
     └── new Google account     → { isNewUser: true, signupToken, name, email }
                                    └── POST /api/auth/signup/complete (same as phone)
```

- Send the **Firebase** ID token (`user.getIdToken()` after `signInWithCredential`), not the raw Google token. The backend verifies it with the same `FIREBASE_*` credentials push uses; without them this answers `503`.
- Accounts are matched on the Google account id only, never on email — a phone account that listed the same address is a different account. A Google account has `phone: null`.
- `name` and `email` on a new account are for prefilling the signup form. A Google signup keeps its verified Google email; any `email` sent to `/signup/complete` is ignored.
- Errors: `400` no `idToken`, `401` invalid / expired / other-project / not-Google token, `503` not configured. `/signup/complete` answers `409` for an already registered Google account.
- `user.signInMethod` on every account response is `phone`, `google` or `apple`.

### Sign in with Apple (iOS)

`POST /api/auth/apple { idToken }` — the same contract as `/api/auth/google`, for a Firebase ID token from a Sign in with Apple sign-in (native Apple sheet with a SHA-256 nonce → `AppleAuthProvider.credentialWithIDToken` → `signInWithCredential`). Accounts are matched on Apple's user id.

- `name` is always `null`: Apple never puts it in the token, and gives it to the app only on the very first sign-in. Prefill from Apple's own credential (`givenName` / `familyName`).
- `email` may be an `@privaterelay.appleid.com` address. It's verified and delivers mail; don't show it to the user as "their" email.
- App Store guideline 4.8: offer it beside Google sign-in on iOS, at least as prominently.
- **Deleting an `apple` account must revoke its Apple tokens** (Apple requirement): after `DELETE /api/auth/me`, get a fresh Apple authorization code and call `FirebaseAuth.revokeTokenWithAuthorizationCode`. That needs the Apple provider in Firebase Authentication to have the Apple Team ID, Key ID and private key filled in.
- The iOS app needs the Sign in with Apple capability (entitlement + the App ID's capability at developer.apple.com) and, for Google on iOS, the `REVERSED_CLIENT_ID` URL scheme in `Info.plist`.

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

---

# Mobile app integration

Everything above is the contract. This section is what a native or React Native client needs on top of it — the parts that differ from a browser, in the order you'll hit them.

## The screen flow

Three screens and one branch. The branch is decided by the server, not by you.

```
┌──────────────┐   /otp/request    ┌──────────────┐   /otp/verify
│ Enter phone  │ ────────────────► │  Enter code  │ ─────────────┬──────────────►  signed in
└──────────────┘                   └──────────────┘              │
                                     ▲   resend                  │ isNewUser: true
                                     └── (same code, any channel)│
                                                        ┌────────▼────────┐
                                                        │ Name + role     │ /signup/complete
                                                        └─────────────────┘
```

Do **not** build separate "Log in" and "Sign up" entry points. There is one entry point. You cannot know whether a number is registered until after the code is verified, and that is intentional (see the enumeration note above). A "Sign up" button that collects a name before verification will have to be thrown away.

## Persist the challenge across process death

`challengeId` is the whole session-in-progress. On Android especially, the OS can kill your app while the user is in Messages copying the code. If `challengeId` lives only in view state, they come back to a blank phone-entry screen having already burned one of their five hourly requests.

Persist `{ challengeId, phone, expiresAtEpochMs }` to disk (plain preferences are fine — a challenge id is not a secret) as soon as `/otp/request` returns, and clear it on success, on expiry, or when the user changes the number. On cold start, if the stored challenge hasn't expired, restore the code screen instead of the phone screen.

## Storing the token

The JWT is a 30-day bearer credential — anyone holding it is the user. It must not go in `AsyncStorage`, `SharedPreferences`, `UserDefaults`, or anything else that's plaintext on a rooted or jailbroken device.

| Platform | Use |
|---|---|
| iOS | Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`) |
| Android | EncryptedSharedPreferences or Keystore-wrapped storage |
| React Native | `react-native-keychain` / `expo-secure-store` |
| Flutter | `flutter_secure_storage` |

The short-lived `signupToken` should stay in memory only. It expires in 15 minutes and is worthless afterwards; writing it to disk is pure downside.

## Restoring a session on launch

On cold start, if a token exists, call `GET /api/auth/me` before showing the signed-in UI:

- `200` → use the returned `user` (it is fresher than anything you cached) and proceed.
- `401` → the token expired or was invalidated. Wipe it from secure storage and show the phone screen.

Don't decode the JWT client-side to check expiry and skip the call. It tells you nothing about whether the account still exists, and hand-rolled JWT parsing on the client is a recurring source of bugs.

Treat a `401` from **any** endpoint the same way: clear the token and bounce to sign-in. There is no refresh token in this phase, so there is nothing to retry with.

## SMS autofill — this one needs a template change

Both platforms can read the code out of the incoming SMS so the user never types it. iOS mostly works for free; **Android does not, and the blocker is server-side.**

**Android (SMS Retriever API)** requires the message body to satisfy a strict format: it must begin with `<#>` and end with an 11-character hash derived from your app's package name and signing certificate.

```
<#> 482915 is your Fidha verification code.
FA+9qCX9VSu
```

That text is produced by the **msg91 DLT template**, not by this backend — `MSG91_SMS_TEMPLATE_ID` selects it and the code is substituted in. So:

1. Generate the app hash (one per signing key — debug, release, and Play App Signing all differ; Play re-signing means the production hash comes from the Play Console cert, not your upload key).
2. Get a DLT template registered containing `<#>` and the hash. **A template amendment needs fresh TRAI/DLT approval, which takes days** — start it early, not the week you ship.
3. Register the new template id in `MSG91_SMS_TEMPLATE_ID`.

The template currently in use (`697ee588a15b2a474b076a53`) was verified delivering on 2026-09-01 but **was not built for SMS Retriever** — assume autofill will not work until a new template is approved. Build the manual-entry path first and treat autofill as an enhancement layered on top.

**iOS** needs no template change. Mark the field `textContentType = .oneTimeCode` (React Native: `textContentType="oneTimeCode"`; Flutter: `autofillHints: [AutofillHints.oneTimeCode]`) and the keyboard offers the code from the notification. iOS finds it heuristically, so keep the word "code" near the digits in the template.

Always keep manual paste working. Autofill fails often enough — dual SIM, message filtering, custom SMS apps — that a screen which only supports autofill is a screen that strands users.

## Don't hardcode the code length

Six digits is the default (`OTP_LENGTH`), not a contract. Build the input so the length is a constant you can change in one place, or better, don't segment it into fixed boxes at all. If you must use per-digit boxes, make the count configurable — a server-side change to five or eight digits should not require an app release.

## The resend button

`/otp/request` and `/otp/resend` both return `resendAvailableInSeconds`. Drive a countdown from it and keep the button disabled until it hits zero. Do not run your own independent 60-second timer — the server's cooldown is authoritative, and a client-side guess that drifts optimistic just produces `429`s.

Render fallback channels from `GET /api/auth/otp/channels`, fetched once when the auth flow opens:

```jsonc
{ "channels": [{ "name": "sms", "label": "SMS" }], "default": "sms" }
```

If the list has only `sms`, show a plain "Resend SMS". When WhatsApp is provisioned server-side it appears in this list and your existing button lights up with **no app release**. Hardcoding a WhatsApp button today ships a button that returns `400`.

Word it as "Get it on WhatsApp", not "Send a new code" — it re-delivers the *same* code. If the delayed SMS lands afterwards, both messages carry the same digits, which is the point.

## Error handling

Map status codes to copy rather than surfacing raw server messages. `error.message` is written for developers.

| Status | Endpoint | What happened | Suggested behaviour |
|---|---|---|---|
| `400` | request | Malformed number | Inline field error; keep them on the phone screen |
| `400` | request/resend | Channel unavailable | Hide that channel button; fall back to SMS |
| `400` | verify/resend | Challenge expired or already used | Clear stored challenge, return to phone screen, "That code expired — request a new one" |
| `401` | verify | Wrong code | Stay on the code screen, clear the input. The message carries the remaining-attempt count if you want to surface it |
| `401` | verify | Attempts exhausted | The challenge is dead. Return to the phone screen — resend will not help |
| `404` | verify/resend | Unknown `challengeId` | Stale persisted challenge; clear it and restart |
| `429` | request | Hourly cap (5/number) | "Too many attempts. Try again in an hour." Do not auto-retry |
| `429` | resend | Cooldown not elapsed | Should be unreachable if your countdown is driven by the server value |
| `502` | request/resend | Provider rejected the send | Real failure — nothing was delivered. Offer retry and, if available, another channel |
| `409` | signup/complete | Number registered meanwhile | Restart the flow; it will now log them straight in |

Network failures are distinct from all of these. A timeout on `/otp/verify` may mean the code *was* consumed — on retry, be ready for `400 already been used` and treat it as "start over", not as a bug.

## Connecting the socket after sign-in

Once you hold a token, the calling layer is unchanged from [calling.md](calling.md): `io(baseUrl, { auth: { token } })`, the token passed in `auth`, not as a header. Connect after sign-in completes and disconnect on sign-out — presence is keyed by user id, and a socket left open keeps the account marked online.

On sign-out: disconnect the socket, wipe the token from secure storage, drop any persisted challenge.

## App Store and Play Store review accounts

Both stores require working demo credentials, and a reviewer cannot receive your SMS. This is what the bypass registry is for, and it is the reason bypass works in production.

Before submitting:

1. An admin creates a bypass entry at `/admin` — a phone number, a fixed code, and the `role` the reviewer should land in.
2. Create **one per role** you want reviewed. A reviewer signing in as `user` sees a different app than one signing in as `service_provider`.
3. Set an `expiresAt` a little past your expected review window, so the credential dies on its own if you forget it.
4. Put the number and code in the store's demo-account fields — App Store Connect "Sign-In Information", Play Console "App access".

The reviewer's experience is identical to a real sign-in: enter number, enter code, land in the app. The account is created automatically on first use with the role and name from the entry, so **they never see the name/role screen**.

Use a number that cannot receive real SMS (a documentation-range or unallocated number) so a real person can never be issued that account. After review, disable the entry — don't leave it live between submissions. If a code ever leaks, `BYPASS_ENABLED=false` kills every entry at once without needing database access.

## Local development without SMS

Same mechanism. Configure a bypass number for each test persona and you can run the entire app against a local backend with no msg91 credentials at all, on a simulator with no SIM. This is the recommended default for day-to-day development — burning real SMS credits on every hot reload is both slow and expensive.

## Things not to do

- **Don't cache the OTP anywhere.** Not in logs, not in crash reports, not in analytics. Scrub `code` from any network-logging interceptor before you ship — request/response loggers leaking OTPs into a third-party crash reporter is a common and serious mistake.
- **Don't screenshot-protect the OTP screen** but *do* consider `FLAG_SECURE` on screens showing wallet balance if that matters to you later.
- **Don't assume `user.email` exists.** It is `null` for anyone who didn't volunteer one. `user.phone` is the identifier to display.
- **Don't build an admin surface in the mobile app.** Admins authenticate with email + password and manage bypass numbers at `/admin` on the web. The mobile app should never call `/api/auth/login` or `/api/admin/*`.
