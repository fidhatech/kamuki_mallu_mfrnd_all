# Fidha / MalluFriend — End-to-End App Workflow

Everything the app does, in the order it happens, with the edge cases that
actually occur. Written against the six backend guides in `lib/raw/`.

One binary serves both sides. `User.role` decides which: `user` (the paying
side) gets Discover / Exclusive / Chat / Wallet / Profile; `service_provider`
(the creator side) gets Studio / Social / Chat / Earnings / Profile. Every
`/api/provider/*` route answers `403` to a plain user, so the creator screens
are never even constructed for one.

**Nobody picks a role.** Signup asks for a gender, and the role follows from it:
a woman is a creator (`service_provider`), a man is a member (`user`). The
mapping lives in `AuthConstants.roleForGender` so the screen and everything that
reasons about it cannot drift apart.

---

## 0. The rule that shapes every screen

**The server decides what you may do; the app renders the answer.**

`GET /api/creators/{id}` returns four verdicts in one request — audio, video,
chat, content — each of the shape:

```json
{ "allowed": false, "reason": "subscription_required",
  "requires": "subscription", "rate": 20, "subscription": null }
```

The app switches on `reason` and never re-derives it. The server evaluates in a
fixed order and reports only the first failure:

```
creator_unavailable → blocked → subscription_required → insufficient_balance → allowed
```

That order is a **product rule**, not an implementation detail. A blocked user
with an empty wallet is told `blocked`, never `insufficient_balance` — we must
not sell credits to someone who cannot use them. Reproducing the chain in the
client is exactly how that goes wrong.

| `reason` | Button becomes | Why |
|---|---|---|
| — (allowed) | `Video · 20/min` → start | |
| `subscription_required` | `Subscribe to unlock` → subscribe sheet | Not a top-up |
| `insufficient_balance` | `Top up · 20/min` → wallet | `rate` = one minute |
| `creator_unavailable` | `Unavailable`, disabled, **no remedy offered** | Nothing the user can do fixes it |
| `blocked` | Navigate back, no explanation | Safety |
| anything unknown | Disabled | An absent verdict is not permission |

Implemented in `lib/views/creator/widgets/access_action.dart`, tested in
`test/access_verdict_test.dart`.

---

## 1. Session

```
Splash → AuthController.bootstrap()
  ├─ no token                 → PhoneView
  ├─ token + GET /auth/me 200 → HomeShell   (socket connects)
  ├─ token + 401              → wipe, PhoneView   (no refresh token exists)
  └─ token + network error    → run on the cached user; the next 401 sorts it
```

Sign-in is phone + one-time code (`/api/auth/otp/*`). `/api/auth/login` is
admin-only and the app must never call it.

A number the server reports as **new** gets one more screen: name, gender, and
an optional email. The gender decides the role (above). `signup/complete` has
nowhere to store the gender itself, so for a creator it is written straight
afterwards with `PATCH /api/provider/me` — best effort, because a creator whose
gender did not save is still signed in and can set it in the profile editor,
and failing the whole signup over it would be worse.

The JWT goes in the Keychain / EncryptedSharedPreferences — it is a 30-day
bearer credential, so whoever holds it *is* the user. The cached `User` object
is not a credential and lives in plain preferences.

**One socket carries everything.** `call:*` and `chat:*` share the connection,
the JWT rides in the handshake `auth` (not a header), and handlers are
registered once in `SocketService` and re-bound automatically on every
reconnect — a controller that registered before a drop keeps working after it.

### Edge cases
- Two tabs / two devices as the same user: presence is keyed by `userId`, so the
  newer socket silently replaces the older one and signaling only reaches the
  newest. Single session per account is the only supported shape.
- Connect rejected (bad/expired token) fires `connect_error`, not a connect
  followed by an error. There is no anonymous mode.
- **A backgrounded socket is a dead socket.** See §7.

---

## 2. Discovery → profile

```
GET /api/creators?sort=&online=&language=&category=&maxAudioRate=&hasContent=&cursor=&limit=
  → { creators: [...], nextCursor }
```

Cursor pagination everywhere — no page, no offset. These lists are written to
constantly; with offsets, one new creator appearing mid-scroll re-shows one row
and silently skips another.

`online` is computed from the API server's **in-memory presence map at the
instant of the request**. Nothing pushes a change. So the first page is
re-fetched on every screen focus and on app resume, and the card's online dot is
never trusted from a ten-minute-old list.

The card's `access` map is the creator's **rule** (`open` /
`subscribers_only`), which is enough for a lock badge and useless as
permission. So the card's audio and video buttons decide nothing themselves: a
tap reads `GET /api/creators/{id}` and then does the one thing that verdict
allows — ring, subscribe, top up, or refuse — and tapping the card itself opens
the profile, where the same verdicts drive the same three actions.

Which call buttons a card shows is the creator's own choice, from her two
availability switches: audio only, video only, both, or neither (in which case
the card says "not taking calls" instead of offering a button that can only
fail).

### Edge cases
- `sort=online` is a *filter*, not an ordering (presence cannot be a stable
  pagination key). `?online=true` does the same on any sort.
- `profilePhotoUrl` is presigned for ~15 minutes: rendered, never persisted, and
  cached by `mediaId` rather than by URL.
- Suspended and blocked creators are already filtered out server-side — the app
  must not reintroduce them from a stale cache.
- Profile `403`/`404` → "this creator isn't available", navigate back. The app
  deliberately does not distinguish "gone" from "suspended". A card's call
  button treats the same pair as "gone" and drops the row without explaining.
- A call type the creator has switched off is refused client-side even when the
  verdict says `allowed`, because the backend still stores one combined
  `acceptingCalls` — see Gap 16. It only ever removes an action, never grants
  one.

---

## 3. Calls (audio & video)

### Happy path

```
caller                         server                        creator
  |-- call:initiate ------------>|                              |
  |<- call:initiated {callId} ---|                              |
  |                              |--- call:ring --------------->|   (30s server timer)
  |                              |<-- call:accept --------------|
  |<- call:accepted -------------|--- call:accepted ----------->|
  |-- call:offer  (SDP) -------->|----------------------------->|
  |<- call:answer (SDP) ---------|<-----------------------------|
  |<-> call:ice-candidate <----->|<---------------------------->|
  |                       … media flows peer-to-peer …
  |<- call:billing-tick ---------|--- call:billing-tick ------->|   every 60s, both sides
  |-- call:end ----------------->|                              |
  |<- call:ended {reason} -------|--- call:ended {reason} ----->|
```

Before initiating, the app fetches `GET /api/turn-credentials` fresh (TTL 3600s)
and passes `iceServers` straight into `RTCPeerConnection`. A `500` there means
`TURN_SECRET` is unset on the server — surface it as "calling is temporarily
unavailable", not a validation error.

### Billing — the part that is easy to get wrong

- The rate is **snapshotted once** at `call:initiate` (`ratePerMinuteVideo` for
  video, `ratePerMinuteAudio` for audio) and never changes for that call, even
  if the creator edits their prices mid-call.
- **Only completed minutes bill.** The first tick lands 60s *after*
  `call:accepted`, then every 60s. A call ending at 2:34 bills exactly 2 minutes
  — the trailing 34 seconds are free. A call under 60s bills nothing.
- `callerBalance` on the tick is authoritative during the call. `GET /api/wallet`
  is the balance at rest and does not move mid-tick.
- Because the first tick is a whole minute away, the caller's balance is
  **seeded** from the wallet when the call starts and re-read on
  `call:accepted` — nothing has been charged yet, so that figure is the balance,
  not an estimate. Once a tick lands the socket owns the number and a slower
  wallet read never overwrites it. Without the seed the caller watched a dash
  for sixty seconds and the low-balance warning could not fire at all.
- The creator sees what they are earning from the first second for the same
  reason: the ring payload carries no rate, so the studio's own rate card
  supplies it (`CallController.providerRateResolver`) until a tick confirms it.
- **Rate 0 = a free call that never emits a single tick.** The UI must not wait
  for a first tick or treat its absence as an error.
- The client runs **no billing timer**. It renders what arrives.

The call screen therefore shows two numbers, deliberately distinct:

| Shown | Source | Meaning |
|---|---|---|
| **Billed / Earned** | `minutesBilled × rate` | What actually moved. Steps once a minute |
| **≈ running** | `billed + rate × (elapsed % 60)/60` | Per-second projection, labelled an estimate, plus "next charge in Ns" |

The estimate exists because a figure that only moves once a minute looks frozen.
It is never presented as a charge. *(See Gap 3 in `BACKEND_REQUIREMENTS.md` —
the product asked for true per-second deduction, which the backend does not do.)*

When `callerBalance < rate × 2`, both sides get a low-balance warning so the
force-end is not a surprise to the creator either.

### Every way a call can end

| Event | Who gets it | App does |
|---|---|---|
| `call:ended {reason:"ended_by_participant"}` | **both** | "Call ended". Tear down media |
| `call:ended {reason:"insufficient_balance"}` | both | Caller: "you ran out of balance". Creator: "the caller ran out" |
| `call:rejected` | caller | "Call declined" |
| `call:missed` | caller only | "No answer" — covers the 30s timeout **and** the creator's socket dropping while ringing. Indistinguishable, handled identically |
| `call:cancelled` | creator | Caller backed out before answer |
| socket `disconnect` mid-call | — | **The call is over.** After a server restart the DB records `server_restart` but no event is ever delivered — do not wait for one |

`call:ended` now goes to **both** participants, including the one who sent
`call:end`, so the handler is idempotent — tearing down an already-torn-down
call is a no-op.

`insufficient_balance` mid-call arrives as **`call:ended`, not `call:error`**.
Never listen for `call:error` to detect a caller running out of funds.

### Pre-call refusals (`call:error`, emitting socket only)

`invalid_payload` · `not_found` · `provider_offline` · `busy` ·
`creator_unavailable` · `blocked` · `subscription_required` ·
`insufficient_balance` · `forbidden`

The last four are the same verdicts the profile already returned. The profile
renders the button up front; the socket error is the race-condition backstop for
something that changed between load and tap. `subscription_required` gets a
Subscribe button on the end screen, `insufficient_balance` gets Top up — and at
most one of them, because the server's ordering guarantees it.

### Edge cases
- No client-side 30s countdown. The server owns it and pushes `call:missed`.
- A local 40s watchdog exists only for total silence (signaling not deployed,
  socket quietly dead).
- Media permissions are requested before `call:initiate`; a decline never leaves
  a half-started call.
- Back-gesture during a live call hangs up rather than silently abandoning it.

---

## 4. Chat — a call that you type

Three objects: a **thread** (one per user↔creator pair, forever), a **session**
(one billed stretch, minutes long), a **message** (forever; attachments 24h).

```
POST /api/chat/threads {creatorId}       → thread (idempotent, no wallet check)
GET  /api/chat/threads/{id}/messages     → newest-first, cursor-paginated

socket  chat:session:start {creatorId}
     ← chat:session:started {sessionId, ratePerMinute, free?}
        chat:message:send {threadId, body, clientMessageId}
     ← chat:message:ack   {clientMessageId, messageId, createdAt, duplicate}
     ← chat:message:new   <persisted message>          (both parties)
     ← chat:session:billing-tick {minutesBilled, payerBalance}   every minute
        chat:session:end {sessionId}
     ← chat:session:ended {reason, minutesBilled}
```

**Opening a thread costs nothing.** History loads, old attachments render, the
transcript scrolls — none of it bills. A session is a separate, deliberate act,
because a session that auto-starts on screen-open charges someone for reading
messages they already paid for. The same applies on reconnect: the app catches
up the transcript, then *offers* "Resume · {rate}/min".

**Free creators are a real case.** `chatPerMinute: 0` ⇒ no session, no billing,
`sessionId: null, free: true`. A composer that waits for a session id hangs
forever; the session bar says "Free" rather than "0/min · 0 minutes billed".

### Optimistic send, and the four rules that keep it honest

1. **Always send a `clientMessageId`.** It matches the ack back to the drawn row
   *and* makes a retry safe — the server stores it under a unique index and
   answers a repeat with the original message and `duplicate: true`.
2. **Take the server's `createdAt`.** Phone clocks are wrong, sometimes by
   minutes, and order comes from server timestamps. Re-sort on ack.
3. **`chat:message:new` for your own message is not a duplicate.** Match
   `clientMessageId` *first*, then `id`.
4. **A missing ack is not a failed send** — the server persists before it
   broadcasts. Mark it stalled, offer retry, and retry with the **same** id.
   Generating a new one is exactly how you send the message twice.

Three visible states: sending (spinner), sent (tick / double-tick when read),
stalled (retry button). Nothing is ever silently dropped.
Tested in `test/chat_reconciliation_test.dart`.

### Session end reasons

| `reason` | Shown |
|---|---|
| `ended_by_participant` | "Session ended · 4 min · 40 credits" |
| `insufficient_balance` | same, **plus** a top-up CTA. Arrives as a state change, not a failed send |
| `idle_timeout` | "Session ended after a quiet stretch" — warned 30s ahead, since 3 minutes of silence is easy to hit while someone finds a photo |
| `server_restart` | same as ended; offer to resume |

Leaving the thread screen ends the session explicitly. The server would end it
on disconnect anyway, but a route pop is not a disconnect — without this the
user pays for a screen they closed.

### Attachments
Upload as `chat_attachment` → confirm → send `{type, mediaId}`. The recipient's
`chat:message:new` already carries a resolved `media.url`. After 24h the message
stays with `media: null, mediaExpired: true` and renders a "photo expired"
placeholder — **a normal state, not an error**. Image caches are keyed by
`mediaId` and evicted on `expiresAt`, or a user keeps seeing something the
product promised to delete.

### `chat:error` handling
`creator_unavailable` / `blocked` → close the composer with a reason ·
`subscription_required` → Subscribe CTA · `insufficient_balance` → Top up CTA ·
`session_inactive` → roll pending rows back to retryable, prompt to start a
session · `rate_limited` → back off.

---

## 5. Subscriptions & content — a completely separate section

Its own tab (**Exclusive**), its own feed, no connection to calling.

Three visibilities, chosen per post:

| `visibility` | Who sees the media |
|---|---|
| `public` | Anyone |
| `subscribers` | Anyone with an active weekly subscription |
| `paid` | Anyone who bought an unlock for **that** post |

**A subscription does not unlock `paid` posts.** That is deliberate — it is how
a creator sells something extra to people who already subscribe — and it is
stated in both the subscribe sheet and the unlock sheet, because users assume
the opposite.

**A viewer who is not entitled never receives a media URL.** Not a broken one,
not an expiring one, not one behind a flag. `media: []`, plus `preview`,
`mediaCount`, `priceCredits` and `reason` — enough to render the lock properly.
The app branches on `entitled` and **never** on `visibility`: a `subscribers`
post is unlocked for a subscriber and locked for everyone else, same visibility,
two different renders.

### Subscribing
`POST /api/subscriptions {creatorId}` → weekly, wallet-paid.
- **Render `active`, never `status`.** `cancelled` + `active: true` = cancelled
  but the paid week has not run out (full access). `active` + `active: false` =
  the nightly tidy-up has not relabelled it yet (no access). `active` is computed
  from dates at read time and is always right.
- Cancel: **no refund, no immediate cut-off** — access runs to `expiresAt`. The
  confirmation dialog says the date, because users cancel expecting one or the
  other and neither happens.
- Renew charges **today's** price, not the original snapshot; renewing early
  extends from the current expiry.
- Nothing auto-renews. `autoRenew` is always `false` — no UI implies otherwise.
- `409` on subscribe = a state-sync problem, not an error: refetch and show what
  they already have.
- `subscriptionWeekly: 0` → "Free", never "0 credits".

### Unlocking a paid post
`POST /api/content/{id}/unlock` → `201` bought / `200` already owned (nothing
charged) / `402` not enough credits / `409` not sold individually / `404` gone.

It is **idempotent**, so a double-tap or a retry after a dropped response is
safe. The `200`/`201` split is what lets the app show a receipt only for a real
purchase. `402` is used *only* for money in this API, so the top-up route is
decided by the status code alone.

**Timed unlocks** expire and can be bought again — indistinguishable from a
subscription lapse unless the UI is explicit, so the price reads
"50 credits · 48h access" and an unlocked timed post shows "Unlocked · 41h left".

### Edge cases
- An empty feed is the **common case** for a new account, not a failure — the
  empty state routes to discovery.
- A `paid` post from a creator you subscribe to still shows locked. Correct.
- A locally cached `entitled: true` is never trusted: the feed and profile
  re-read on focus and on resume.
- An admin take-down 404s the post for users; the creator still sees it, badged.

---

## 6. Wallet, coins and top-up

One wallet, one integer credit, every stream: `seed`, `topup`,
`call_debit`/`call_credit`, `chat_debit`/`chat_credit`,
`content_debit`/`content_credit`, `subscription_debit`/`subscription_credit`.
The ledger tags each row by stream and the wallet screen icons them accordingly.

```
GET  /api/wallet/topup/packages   → { provider, packages:[{id, credits, amountMinor, currency}] }
POST /api/wallet/topup/order      → { order, providerOrderId }
       ↓ payment SDK
     poll GET /api/wallet until the balance moves
```

**Nothing is credited when the order is created**, and the SDK's success
callback is not proof of anything — credits arrive when the provider calls the
backend's webhook, which can land before *or* after that callback. So the app
polls for ~12s, then shows "this is taking a while · check again" rather than
blocking forever or claiming a failure that has not happened.

`amountMinor` is the smallest currency unit (9900 = ₹99.00); divide by 100 only
for display, never store money as a float.

`provider: "dev"` moves no money and is disabled in production. The screen says
so plainly instead of pretending a purchase happened.

---

## 7. The creator side

**A creator is live from signup.** `verification.state` defaults to `approved`,
they appear in discovery immediately, and calls and chat work straight away.
The only transition that happens in practice is an **admin suspension** →
`rejected`, which hides them from discovery, closes calls and chat, and hides
their profile photo, cover and voice sample from everyone but themselves. The
banner says plainly that **only an admin can lift it** — re-uploading a voice
sample or a photo will not, and implying otherwise leaves a suspended creator
re-recording forever.

### Studio
- **Availability** — three switches: **audio calls**, **video calls** and
  chats, optimistic with rollback. Audio and video are independent, so a creator
  who will talk but not be seen keeps the voice revenue; the user app then draws
  one call button instead of two, on the profile and on the discovery card. The
  backend still stores a single `acceptingCalls` (derived here as
  `audio || video`), so the split is sent as two extra fields and the studio
  says plainly when the server did not keep them — see Gap 16. All of it is
  *separate from being online*: a creator can be connected and not accepting
  calls, which the user app sees as `creator_unavailable`, not "offline".
- **Edit profile** — `PATCH /api/provider/me`: display name, bio (500-character
  cap enforced while typing, not by a `400`), gender, date of birth (the picker
  cannot reach an under-18 date), languages, categories, profile and cover
  photo. Photos upload the moment they are picked, because a `mediaId` is only
  attachable once its upload is confirmed. Only changed fields are sent — the
  PATCH is partial by contract.
- **Rates & access** — four prices (audio/min, video/min, chat/min,
  subscription/week) as **integer steppers**, because a fractional rate would not
  fail at save time, it would fail at every billing tick, silently. `0` renders
  "Free". Plus per-feature `open` / `subscribers_only`. A price change never
  affects anything already running — the editor says so.
- **Posts** — files upload the instant they are picked, so publishing is one
  fast request. Posts go **live immediately**; moderation is reactive. The
  creator's own grid shows taken-down posts badged rather than missing.
  A teaser image is pushed hard for anything gated: without one, the lock is a
  blank card and nobody taps a blank card.
- **Voice verification** — records a sample and **nothing else**. The screen says
  so explicitly.
- **Earnings** — `balance` (now) vs `totals` (all-time gross per stream). They
  answer different questions and creators reasonably confuse them, so both are
  shown side by side.
- **Withdraw** — see Gap 1. Built, wired, flag-gated; today it shows an honest
  "not live yet, your balance is safe and carries over".

### The warning the console owes its creators

Push notifications do not exist, and a socket dies when the OS suspends the app.
**An incoming call cannot ring a phone where the app is closed or backgrounded.**
Nothing the app can do works around this, so the console says it rather than
letting a creator conclude the product is broken when calls never arrive.

---

## 8. Media pipeline (one path for every file)

```
POST /api/media/upload-url {kind, mimeType, sizeBytes}  → {mediaId, uploadUrl, headers, expiresIn}
PUT  <uploadUrl>   raw bytes, with the returned headers → 200 from S3
POST /api/media/{mediaId}/confirm                        → status: uploaded
use mediaId
```

**Bytes never pass through the backend.** There is no multipart endpoint.

- **Send the returned `headers` verbatim.** `Content-Type` is part of what was
  signed; changing or dropping it gives `403 SignatureDoesNotMatch` — the single
  most common way this breaks.
- **The body is the file.** Not `FormData`. A multipart envelope gets stored as
  the object and the image is permanently corrupt in a way that only shows up
  when someone tries to view it.
- **Confirm is not optional.** An unconfirmed `mediaId` is rejected everywhere.
- Retry policy: 3 attempts on the **same** URL (1s, 4s backoff) — S3 overwrites
  cleanly and re-presigning early orphans the first row. Only on
  `403 Request has expired` do we presign again and start over.
- The in-flight upload is persisted before the PUT, so a killed app can finish on
  relaunch. The case that bites without it: bytes landed, app died during
  confirm, photo now exists in S3 and is invisible forever.
- Size and type limits are **never hardcoded** — the API's `413`/`400` message
  carries the real number.
- Moderation: everything except `chat_attachment` starts `pending`. A creator
  sees their new photo instantly; nobody else does until it clears.

---

## 9. Edge-case matrix

| Situation | What the app does |
|---|---|
| Socket drops mid-call | Call is over. Tear down. No `call:ended` will come |
| Socket drops mid-chat | Session is over. Backfill over REST, then **ask** before resuming |
| Rate 0 on a call | Normal call, zero ticks, nothing charged. Never wait for a tick |
| Rate 0 on chat | No session at all. Composer open immediately. Show "Free" |
| Call ends at 0:45 | Nothing charged. "Under a minute — nothing was charged" |
| Caller runs out mid-call | `call:ended reason=insufficient_balance` on both sides |
| Wallet runs out mid-chat | `chat:session:ended reason=insufficient_balance` + top-up CTA. Transcript kept |
| Nobody types for 3 min | Warned at 2:30, `idle_timeout` at 3:00 |
| Ack never arrives | Stalled, not failed. Retry the **same** `clientMessageId` |
| Double-tap unlock | Idempotent: `200`, no second charge, no receipt |
| Subscribe when already subscribed | `409` → refetch and show the existing one |
| Cancel a subscription | Access continues to `expiresAt`. No refund. Dialog says the date |
| Timed unlock expires | Post relocks and can be re-bought. "48-hour access" labelling makes this legible |
| Chat attachment past 24h | "This photo has expired" placeholder. Normal state |
| Blocked mid-session | Leave the screen. Never explain, never say who blocked whom |
| Creator suspended | 404 to users. Creator sees a banner: only an admin can lift it |
| Post taken down | Gone for users; badged for its creator |
| Presigned URL expires | Re-resolve by `mediaId`. Never persist a URL |
| Upload URL expires mid-PUT | Presign again, start over. Do not retry the dead URL |
| App killed mid-upload | Resumed on launch from persisted state; confirm-only if the bytes landed |
| App backgrounded | Socket dies. No calls, no messages. Warned in both UIs |
| Payment SDK succeeds, webhook late | Poll ~12s, then "taking a while · check again". Never "failed" |
| Token expires (401) | Wipe and bounce to sign-in. There is no refresh token |
| Two sessions, same account | Only the newest socket receives signaling |
| Standalone (non-replica-set) Mongo | Calls run but **no tick ever arrives** and no balance moves. An ops symptom, not a client bug |

---

## 10. Where things live

```
lib/core/config/app_config.dart      feature flags, one per backend gap
lib/core/network/socket_service.dart one socket, reconnect-safe handler registry
lib/core/network/media_uploader.dart the S3 PUT and its retry policy
lib/core/media/upload_service.dart   presign → PUT → confirm, resumable
lib/data/models/                     one model per backend contract
lib/data/repositories/               one repository per endpoint group
lib/controllers/                     one controller per screen concern
lib/views/discovery|creator|content|chat|wallet|subscriptions|creator_console|call
```

Companion document: **`BACKEND_REQUIREMENTS.md`** — what the product asked for
that the backend does not do yet, and the contracts the app is already written
against.
