# What the app needs from the backend

Everything below is a real gap between the **product agenda** and what the six
guides in `lib/raw/` describe. Each item says what the product asked for, what
the backend does today, what breaks because of it, and the contract the app is
already written against.

The app ships with a flag per gap in `lib/core/config/app_config.dart`. The
screens behind those flags are **built and wired**, not stubbed — when an
endpoint lands, the change is one boolean.

**Blocking for launch: Gaps 1, 2, 6, 7, 9, 11, 16.**
Everything else degrades gracefully today.

---

## Gap 1 — Creator withdrawals ✅ resolved

**Was:** *"There is no withdrawal. Credits accumulate; payouts are a later
phase. Don't build a 'withdraw' button that has nothing behind it."*

**Now:** `payoutMethodService`/`payoutService` back the whole flow — a
`manual` provider (admin marks a request paid by hand) and a `razorpayx`
provider (RazorpayX Payouts, fully automated), switchable from the admin
console with no redeploy. `AppConfig.withdrawalsEnabled` is `true`.

### Contract the app is wired against

```
GET  /api/provider/me/withdrawals/policy
  → { minimumCredits, creditToMinor, currency, feeMinor, available }
     creditToMinor: how many minor currency units one credit converts to.
     The app validates against this, never a client constant.

GET  /api/provider/me/payout-methods
  → { methods: [ { id, type: "bank_account"|"upi", label, verified, isDefault } ] }
     `label` is masked for display ("•••• 4821", "name@bank").
     The app never holds a full account number after submission — raw details
     are sealed at rest server-side and never returned by any response.

POST /api/provider/me/payout-methods
     { type, ...details } — flattened alongside type, not nested
       bank_account: { accountHolderName, ifsc, accountNumber }
       upi: { vpa }
  → the created method (verified immediately on `manual`; run through
     RazorpayX Fund Account Validation on `razorpayx`)

POST /api/provider/me/withdrawals
     { credits, payoutMethodId }
  → 201 { id, credits, amountMinor, currency, status:"pending",
          payoutMethodLabel, requestedAt }
     400 below the policy minimum, or a non-integer credits value
     402 not enough spendable balance
     404 payout method not found
     409 an unverified payout method

GET  /api/provider/me/withdrawals?cursor=&limit=
  → { withdrawals: [ { id, credits, amountMinor, currency, status,
                       payoutMethodLabel, rejectionReason, requestedAt,
                       settledAt } ], nextCursor }
     status: pending | processing | paid | rejected | failed | cancelled
       (revised from the original proposal below — there is no separate
       "approved" state, since approving a request *is* sending it; a
       processing request has been sent and is awaiting a terminal RazorpayX
       outcome, and a post-send decline lands as "failed" rather than
       "rejected" — that name is reserved for an admin declining pre-send)
```

**Critical semantic, confirmed as built:** the request **debits and holds**
the credits immediately, not at settlement — `withdrawable = balance − held`
now treats `pending` and `processing` as held (not `pending`/`approved`, since
`approved` no longer exists). A rejection, a post-send failure, or a
cancellation all return the hold via a `withdrawal_refund` ledger entry.

**Admin side:** `GET /api/admin/withdrawals` (queue), `POST
.../:id/send` (approve = send, one action), `POST .../:id/mark-paid`
(manual-provider settlement), `POST .../:id/reject` (reason required, pending
only), `POST .../:id/reconcile` (razorpayx, polls a stuck `processing`
request), plus `GET/PATCH /api/admin/payout-settings` and
`/api/admin/payout-policy`.

---

## Gap 2 — Admin-owned rate card ⛔ blocking

**Asked for:** "This needs to be set manually by admins. We should be able to
set different rates such as a specific rate per minute for video calls and a
different rate per minute for audio calls."

**Today:** the *creator* owns their prices — `PATCH /api/provider/me/pricing`
takes all four (`audioPerMinute`, `videoPerMinute`, `chatPerMinute`,
`subscriptionWeekly`). There is no admin rate control and no notion of a
platform default or a cap.

**Impact:** the pricing screen currently lets a creator type a number the
product intends the admin to own. If admin control is added without deciding
precedence, one of the two silently wins and the other's UI lies.

**Flag:** `AppConfig.creatorCanEditPricing` — set it to `false` and
`pricing_view.dart` turns read-only with "Your rates are set by the admin team",
while still letting the creator control *who* may reach them.

### Decide and tell us which

| Model | What the app does |
|---|---|
| **A. Admin sets all rates** | Flip the flag. Creator sees the numbers, cannot edit |
| **B. Admin sets a default + min/max; creator picks within it** | Needs `GET /api/provider/me/pricing/policy → { audio:{min,max,default}, … }`; the steppers clamp to it |
| **C. Admin sets per-creator overrides** | Same read-only UI as A, but `GET /api/provider/me` must return who set the value so the copy is accurate |

Whichever is chosen, the audio and video rates must stay independent — the
snapshot at `call:initiate` already picks per `callType`, so this is only about
who writes them.

---

## Gap 3 — "Coins deducted per second"

**Asked for:** "Males have their coins deducted per second."

**Today:** `billing.md` — *"Billing is whole completed minutes only; the trailing
partial minute is always free. There are no per-second charges and no rounding
config."* `BILLING_TICK_MS` is 60000 and there is no pro-rating.

**Impact:** a 2:34 call bills 2 minutes and the last 34 seconds are free.
Over many short calls that is real, unbilled revenue.

**What the app does now:** shows the confirmed `minutesBilled × rate`
prominently, and a clearly-labelled per-second projection (`≈ 12.4 · next
charge in 23s`) beside it, so the number moves the way users expect without ever
presenting an estimate as a charge.

### Two ways to close it — pick one

**A. True per-second billing (matches the agenda).**
Drop `BILLING_TICK_MS` to ~10s and bill `rate × elapsedSeconds / 60` in whole
credits, carrying the remainder. Keep the event name and shape, add fields:

```json
{ "callId": "...", "secondsBilled": 154, "creditsBilled": 13, "callerBalance": 87 }
```

The app renders whatever arrives; only the labels change.

**B. Keep whole minutes, confirm it is intended.**
Then the current UI is already correct and this gap closes as a documentation
item. Say so explicitly — right now the client is guessing.

The same question applies to chat, which bills identically.

---

## Gap 4 — Voice chat rooms

**Asked for:** "Male users can join voice chat rooms by spending coins. Female
creators can also join and interact. Separate from private calls."

**Today:** nothing. No endpoints, no socket namespace, no model.

**Flag:** `AppConfig.voiceRoomsEnabled` (no UI built — this is a feature, not a
gap in an existing one, and it needs a design decision first)

### Minimum contract to build against

```
GET  /api/rooms?cursor=&limit=          → { rooms:[{ id, title, hostId, host,
                                              participantCount, maxParticipants,
                                              entryCostCredits, perMinuteCredits,
                                              isLive }], nextCursor }
POST /api/rooms            (creator)     { title, maxParticipants, entryCostCredits }
POST /api/rooms/{id}/join                → 201 { roomId, seat, rtcToken }
                                           402 not enough credits
POST /api/rooms/{id}/leave               → 204

socket  room:joined   { roomId, participants:[...] }
        room:user-joined / room:user-left
        room:speaking  { userId, isSpeaking }
        room:mute      { userId, muted }         (host can mute)
        room:billing-tick { roomId, creditsBilled, balance }
        room:ended    { roomId, reason }
```

**Decisions we need from you before building the UI:**
1. Entry fee once, per-minute while inside, or both?
2. Who is paid — the host, split across creators on stage, or the platform?
3. Group audio needs an SFU (LiveKit / Agora / mediasoup). Mesh WebRTC does not
   scale past ~4 participants, and the current backend only relays signaling.
   Which one, and does the client get a token from us?
4. Are creators paid per listener-minute or per room-minute?

---

## Gap 5 — AI companion / chatbot

**Asked for:** "An AI-powered chatbot that users can chat with as a virtual
companion."

**Today:** nothing.

**Flag:** `AppConfig.aiCompanionEnabled`

**Recommendation:** model it as a **creator-shaped peer** so it reuses the entire
chat stack — thread, transcript, optimistic send, billing — rather than becoming
a second messaging system. Then the only new surface is:

```
GET  /api/ai/companions            → [{ id, name, persona, avatarMediaId,
                                        perMessageCredits | perMinuteCredits }]
POST /api/chat/threads { companionId }   (same endpoint, same thread shape)
socket chat:message:new                  (the reply arrives as a normal message)
```

**Decisions needed:** billed per message or per minute? Is the transcript
retained? Which model, and who owns the safety/moderation layer on the replies?

---

## Gap 6 — Creator approval gate ⛔ blocking

**Asked for:** "Female creators must complete voice verification. Their account
should be reviewed and approved by the admin **before they are allowed to
receive calls**."

**Today:** the exact opposite. `creator-profiles.md`: *"A creator is live from
the moment they sign up. There is no approval gate: `verification.state`
defaults to `approved`, they appear in discovery immediately, and calls and chat
work straight away."* `POST /api/provider/me/verification` records a voice
sample and **deliberately does not change the state**. `unverified` and
`pending` are defined but nothing ever sets them.

**Impact:** an unvetted account can take paid calls from minute one. This is a
trust-and-safety hole, not a UX one.

### What we need

```
On creator signup:  verification.state = "pending"     (not "approved")

POST /api/provider/me/verification { voiceSampleId }
  → sets state "unverified" → "pending" and enqueues an admin review
     (today it stores the id and changes nothing)

Admin:  GET  /api/admin/verifications?state=pending
        POST /api/admin/verifications/{userId}/approve
        POST /api/admin/verifications/{userId}/reject { reason }

accessService: state != "approved" ⇒ creator_unavailable for audio, video and
               chat, and the creator is filtered out of GET /api/creators.
```

The app already renders all four states — `pending` and `unverified` show
"not live yet", `rejected` shows the reason — so this needs **no client change**
once the server starts setting them. `console_view.dart` and
`verification_view.dart` are ready.

---

## Gap 7 — Content pre-moderation ⛔ blocking

**Asked for:** "For subscription creators, their photos and videos must also be
verified by the admin **before their profiles become visible to users**."

**Today:** `content-and-subscriptions.md`: *"The post is live immediately —
`moderationState: 'approved'` with `publishedAt` set. There is no review step to
wait through. Moderation is reactive: an admin can take a post down afterwards."*

**Impact:** unreviewed photos and videos are purchasable by users the instant
they are uploaded. For this product category that is the highest-risk gap in the
list.

### What we need

```
POST /api/content       → moderationState: "pending", publishedAt: null
                          (invisible to users; the creator sees it badged)

Admin:  GET  /api/admin/content?state=pending
        POST /api/admin/content/{id}/approve   → publishedAt set, media resolves
        POST /api/admin/content/{id}/reject { reason }

GET /api/content/feed and /api/creators/{id}/content: approved + published only.
```

Media approval is already wired to the parent object (approving a post clears
its media and preview), so this is a state-machine change rather than a new
pipeline. The app's own grid already badges a non-approved post for its creator
— it needs the `moderationState` values to actually vary.

---

## Gap 8 — "Separate payment systems"

**Asked for:** "Separate payment systems should be maintained for subscriptions,
private calls, and coin purchases."

**Today:** one wallet, one integer credit. Everything debits the same balance;
the ledger distinguishes streams only by transaction `type`
(`call_debit`, `chat_debit`, `content_debit`, `subscription_debit`, …).

**We need to know which you mean**, because they are very different builds:

| Reading | What changes |
|---|---|
| **A. Separate accounting** (reporting per stream) | Already satisfied. The ledger types exist and the app already tags every row by stream |
| **B. Separate purchase rails** (subscriptions billed as real money via the store, coins bought separately) | A significant change — and note **Apple and Google require IAP for digital subscriptions**, which is probably the real driver here |
| **C. Separate balances** (a "call wallet" distinct from a "coin wallet") | Needs `GET /api/wallet` to return per-purse balances and every debit to name its purse. The app would need a purse selector everywhere |

Our recommendation is **A + B**: keep one credit balance (it is far simpler for
users and it is what the backend already does), and make subscriptions a
store-billed product because the platforms will insist on it.

---

## Gap 9 — Push notifications ✅ resolved (Android; iOS VoIP push deferred)

**Now:** `POST /api/devices`, `DELETE /api/devices/{token}` and eight data-only
push types exist — see `implementation-guide/push-notifications.md`. A creator
with no live socket but a registered device is rung by push, and the ring is
re-delivered over the socket when the app connects. The client registers on
sign-in/start/token refresh, unregisters on sign-out, and draws every push via
`CallNotificationService`; the "keep the app open" warnings now show only while
`PushService.instance.active` is false. Needs `android/app/google-services.json`
in the build and `FIREBASE_*` on the server to actually deliver.

### Original gap (kept for history)

**Asked for:** implicitly, by "creators can receive one-to-one calls".

**Today:** Roadmap Phase 6, unbuilt. `calling.md` calls it *"the biggest
remaining gap: a backgrounded socket is a dead socket, so an incoming call does
not ring a phone that isn't in the foreground. Nothing the app can do works
around this."* Same for chat.

**Impact:** a creator must keep the app open, on screen, to earn anything. In
practice that means the calling feature does not work.

### What we need

```
POST /api/devices { token, platform: "ios"|"android" }
DELETE /api/devices/{token}

Server pushes on:
  • call:ring          → high-priority / VoIP push, so the OS can wake the app
                         (iOS: PushKit + CallKit; Android: FCM high priority +
                          a full-screen intent)
  • chat:message:new   → normal push
  • withdrawal settled, subscription expiring
```

The client already has `flutter_local_notifications` wired for the in-app
incoming-call banner; it needs a server that can wake the process. Until then
both the creator console and the chat inbox carry an explicit warning, because a
silent failure would read as a broken product.

---

## Gap 10 — Call history ✅ resolved

**Was:** *"There's still no `GET` for past or in-progress `Call` records. The
only way a client learns about a call is by being a live socket participant
while it happens."* `GET /api/wallet` is capped at 20 ledger entries.

**Now:** both endpoints exist and the client is wired against them —
`CallRepository.history()`/`.call(id)`, `CallHistoryController`,
`CallHistoryView` (reachable from Profile → Call history, either role).
`AppConfig.callHistoryEndpointExists` is `true`.

```
GET /api/calls?cursor=&limit=
  → { calls:[{ id, role: "caller"|"provider",
               peer:{id,name,displayName,profilePhotoId}, callType, status,
               ratePerMinute, minutesBilled, creditsSpent, endReason,
               startedAt, endedAt, createdAt }], nextCursor }

GET /api/calls/{id}   → the same, one record (a receipt)
```

Shipped shape differs from what we'd guessed above in two small ways worth
noting for anyone cross-referencing an older client: no `role` query param —
an account is unambiguously the caller or the provider on any given call, so
the server just checks both sides — and the field names follow
`chatService.serializeSession`'s own convention (`ratePerMinute`, not
`ratePerMinuteSnapshot`; `creditsSpent`, not `creditsBilled`, derived
server-side as `minutesBilled × ratePerMinute` rather than stored).

---

## Gap 11 — A real payment gateway ⛔ blocking

**Today:** `provider: "dev"` moves no money and is *"disabled entirely when the
backend runs in production"*.

**Needed:** a live gateway (Razorpay / Stripe) behind the existing shape. The app
is built so that **only the SDK call in the middle changes** — order creation,
webhook-driven crediting and the wallet poll are already correct.

Please confirm: the gateway, whether `providerOrderId` stays the SDK handle, and
that crediting stays webhook-driven (the app deliberately does not trust the
SDK's success callback, because the webhook can land either side of it).

---

## Gap 12 — Ops / environment

| Item | Symptom if wrong |
|---|---|
| **Replica-set MongoDB** | Per-minute billing runs in a transaction. On a standalone `mongod`, **calls connect but no `call:billing-tick` ever fires and no balance moves.** Looks exactly like a client bug; it is not |
| **coturn actually running** | `GET /api/turn-credentials` issues valid-looking credentials regardless. Easy NAT works via STUN; hard NAT silently fails to connect |
| **`TURN_SECRET` set** | `500` from `/api/turn-credentials`. The app shows "calling is temporarily unavailable" |
| **S3 configured** | `503` on presign → "uploads are unavailable right now" |
| **Single-process signaling** | Presence and the call registry are in-memory `Map`s. Two instances behind a load balancer would break calling outright. Needs a Redis adapter before scaling |

---

## Gap 13 — Presence is never pushed

**Today:** no event tells the app a creator came online or went offline;
`online` is a point-in-time snapshot.

**Impact:** the app refetches page one on every screen focus and every resume,
which is wasteful and still stale between refreshes.

```
socket  presence:changed { userId, online }   (to anyone with them in view,
                                               or a lightweight subscribe)
```

Low priority — the polling works — but it is a visible quality difference.

---

## Gap 14 — Admin panel surface

The agenda asks for: review and approve creator registrations; verify voice
samples, profile photos and subscription content; manage creator and user
accounts, earnings, withdrawals, subscriptions and reports.

Of that, the **mobile app needs nothing** — but it depends on these existing,
because they are what set the states the app renders:

- Verification queue → Gap 6
- Content moderation queue → Gap 7
- Withdrawal queue → Gap 1
- Suspend / restore a creator → **exists** (`verification.state` → `rejected`
  with a reason; the app already renders it)
- **Reports** → nothing exists. `POST /api/reports { targetId, reason, context }`
  plus an admin queue. The app has blocking but no reporting, and app-store
  review for this category will ask for it.

---

## Gap 16 — Separate audio / video availability ⛔ blocking

**Asked for:** a creator chooses audio and video independently — "I will take a
voice call but not a video one" — and the user app offers only what she has
switched on.

**Today:** `availability` is one flag for both. `PATCH
/api/provider/me/availability` takes `acceptingCalls` / `acceptingChats`, and
`accessService` answers `creator_unavailable` for *both* call types when
`acceptingCalls` is off. There is no way to express "audio yes, video no": the
per-feature `access` rule is about subscriptions (`open` /
`subscribers_only`), not availability, and a price of `0` means free, not
disabled.

**What breaks:** a creator who only wants voice calls has to turn calls off
entirely and loses the audio revenue too. And because the user app now shows a
call button per type on the discovery card, a video button that cannot be
honoured is a call that rings, connects and surprises her on camera.

### Contract the app is already written against

```
PATCH /api/provider/me/availability
{ "acceptingAudioCalls": true, "acceptingVideoCalls": false, "acceptingChats": true }
```

- Echo both fields back in `availability` on `GET /api/provider/me`,
  `GET /api/creators` and `GET /api/creators/{id}`.
- Keep `acceptingCalls` as the derived combined flag (`audio || video`) so
  nothing that reads it today changes behaviour.
- `accessService` should refuse the *specific* type:
  `audio` → `creator_unavailable` when `acceptingAudioCalls` is false, `video`
  likewise, and `call:initiate` should do the same for its `callType`.

### What the app does until then

- The client sends the two fields alongside the combined one; a `400` from
  strict body validation falls back to sending only `acceptingCalls` /
  `acceptingChats`, so the toggle is never dead.
- `CreatorAvailability.acceptingAudioCalls` / `acceptingVideoCalls` fall back
  to `acceptingCalls` when the fields are absent, so an un-updated server
  behaves exactly as it does today rather than reading as "both off".
- Whether the split was actually stored is **detected** from what the server
  echoes, and the studio says plainly that callers may still be offered both
  until the backend catches up.
- The user app refuses a call type the creator has switched off even when the
  verdict says `allowed`. That only ever *removes* an action, never grants one —
  but it means the refusal is client-side copy rather than a server verdict,
  and a user on a stale screen can still reach `call:initiate`. Only the
  backend check closes that.

---

## Gap 15 — Smaller items

| # | Item | Today | Why it matters |
|---|---|---|---|
| 15a | **Refresh tokens** | None. A 401 is a hard sign-out | A 30-day JWT expiring mid-call logs the user out with no recovery |
| 15b | **`GET /api/auth/me` for creators** | Returns the `User`, not the profile | Two calls on launch instead of one |
| 15c | **24h attachment deletion** | The API refuses after 24h, but the S3 lifecycle rule means the object can physically survive ~48h | If user-facing copy says "disappears in 24 hours", that promise needs a stricter mechanism. Flagged in `media-uploads.md` |
| 15d | **Wallet ledger pagination** | Capped at 20, no cursor | `GET /api/wallet?cursor=` — the creator's earnings ledger already has it; the user's does not |
| 15e | **Chat rate on an inbox row** | Absent | The thread screen cannot label its session bar without a second profile fetch. Add `peer.chatPerMinute` to `GET /api/chat/threads` |
| 15f | **Unlock expiry on a post** | Not returned | A timed unlock cannot show "41h left" without it. Add `unlockExpiresAt` to entitled `paid` posts (the app already parses it) |
| 15g | **Blocks list shape** | Undocumented | `GET /api/blocks` returns *what*? The app parses defensively; a documented `{ blocks:[{id, user:{...}, createdAt}] }` would let us build an unblock screen |

---

## Summary

| # | Gap | Blocking | App status |
|---|---|---|---|
| 1 | Creator withdrawals | ⛔ | Built, flag-gated |
| 2 | Admin-owned rates | ⛔ | Built, flag-gated |
| 3 | Per-second billing | | Per-second estimate shown; needs a decision |
| 4 | Voice chat rooms | | Not built — needs design answers |
| 5 | AI companion | | Not built — reuse chat |
| 6 | Creator approval gate | ⛔ | **App already renders all states** |
| 7 | Content pre-moderation | ⛔ | **App already badges non-approved** |
| 8 | Separate payment systems | | Needs a decision on what it means |
| 9 | Push notifications | ⛔ | Warned in both UIs |
| 10 | Call history | | Flag-gated |
| 11 | Real payment gateway | ⛔ | Built against the shape; test-mode notice shown |
| 12 | Ops (replica set, TURN, S3) | ⛔ | Failure modes documented |
| 13 | Presence push | | Polling on focus |
| 14 | Admin queues + reports | ⛔ | Depends on 1, 6, 7 |
| 15 | Smaller items | | Handled defensively |
| 16 | Separate audio / video availability | ⛔ | Built; client-side until the API stores it |

**Seven of these block launch.** Two of the six — creator approval and content
pre-moderation — need no client work at all: the app already renders every state
correctly and is simply never sent anything but `approved`.
