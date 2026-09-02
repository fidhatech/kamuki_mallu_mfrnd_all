# Fidha — Build Roadmap

Tracking checklist for the client's feature list. One phase at a time, in the order below.
Tick items as they land. Phases 1–4 are done and shipped.

---

## Where we are

| | Feature | State |
|---|---|---|
| ✅ | Accounts, roles, RBAC | Done (Phase 1) |
| ✅ | Wallet + append-only ledger | Done (Phase 1) — **simulated credits, no real money** |
| ✅ | 1-to-1 audio/video calls (WebRTC, signaling, TURN) | Done (Phase 2) |
| ✅ | Per-minute call billing | Done (Phase 3) |
| ✅ | Mobile OTP auth + bypass registry + admin panel base | Done (Phase 4) |
| ⬜ | Creator verification & approval | Phase 5 |
| ⬜ | Push notifications / incoming-call delivery | Phase 6 |
| ⬜ | Real payments + coins | Phase 7 |
| ⬜ | Creator earnings & withdrawals | Phase 8 |
| ⬜ | Weekly subscriptions + exclusive content | Phase 9 |
| ⬜ | Voice chat rooms | Phase 10 |
| ⬜ | AI companion chatbot | Phase 11 (independent — can start anytime) |
| ⬜ | Reports & moderation | Phase 12 |

---

## Decisions needed before we start

These change the architecture, so they're worth settling with the client early rather than
discovering mid-build. Each blocks the phase named.

- [ ] **App store billing rules → blocks Phase 7.** Coins and content subscriptions are digital
      goods, which normally means Apple IAP and Google Play Billing are *mandatory* (~15–30% cut),
      not Razorpay. Paid 1-to-1 calls with a real person may qualify for external payment under the
      person-to-person services carve-out. **Verify current policy with both stores before
      designing payments** — getting this wrong means a rejected app or a rebuilt payment layer.
      It may mean two payment paths: IAP for coins/subscriptions, a gateway for call top-ups.
- [ ] **"Separate payment systems" — what does the client mean?** Separate *balances*
      (coins ≠ call credits ≠ subscription), separate *gateways*, or both? Today there is one
      wallet with one credit balance. Recommendation: separate balances, one ledger.
- [ ] **Gender in the data model.** The brief says "female creators" and "male users". The current
      schema is genderless (`user` / `service_provider`). Do we add a gender field and gate features
      on it, or keep it role-based? Has product, legal, and moderation consequences.
- [ ] **Voice rooms need an SFU → blocks Phase 10.** The current WebRTC layer is peer-to-peer,
      which works for 2 people and collapses past ~4. Multi-party rooms need a media server
      (LiveKit, Agora, mediasoup, Janus). Build vs. buy is a cost and ops decision.
- [ ] **Content storage & moderation → blocks Phase 9.** Photos/videos need object storage
      (S3 / Cloudflare R2), signed URLs, and a moderation pipeline. Who reviews, and how fast?
- [ ] **Payout compliance → blocks Phase 8.** Paying creators real money in India needs KYC
      (PAN, bank verification) and a payout rail (RazorpayX, Cashfree Payouts). TDS/GST treatment
      is an accounting question, not an engineering one — get an answer before building.

---

## Phase 5 — Creator verification & approval

*No external dependencies. Do this first — right now any `service_provider` can take calls.*

- [ ] Add an approval state machine to the creator profile: `pending → under_review → approved / rejected`
- [ ] Voice-sample upload endpoint + storage
- [ ] Block `call:initiate` against any creator not in `approved` — with a clear client-facing reason
- [ ] Hide unapproved creators from `GET /api/providers`
- [ ] Admin: review queue — play voice sample, approve/reject with a reason
- [ ] Notify the creator on approval or rejection
- [ ] Re-verification path when a creator changes their voice sample or profile

## Phase 6 — Push notifications & incoming calls

*Without this, calling does not work on a real phone. The app must ring while backgrounded or killed.*

- [ ] FCM (Android) + APNs (iOS) integration, device-token registration per user
- [ ] VoIP push for incoming calls — CallKit (iOS) / ConnectionService (Android)
- [ ] Ring the callee via push, not just the socket (a backgrounded socket is a dead socket)
- [ ] Call timeout / missed-call handling when the device never wakes
- [ ] Notifications for: incoming call, missed call, low balance, approval result, withdrawal status
- [ ] Token cleanup on logout and on device change

## Phase 7 — Payments & coins

*The single biggest blocker: Phases 8, 9 and 10 all depend on it. Settle the store-billing question first.*

- [ ] Decide and integrate the payment rail(s) per the decision above
- [ ] Coin packs: catalogue, purchase flow, receipt verification (server-side — never trust the client)
- [ ] Separate balances on the wallet: `coins`, `callCredits` (extend the existing ledger, don't fork it)
- [ ] Idempotent payment webhooks — a retried webhook must never double-credit
- [ ] Purchase history and receipts for the user
- [ ] Refund and chargeback handling
- [ ] Admin: view transactions, issue manual credits/adjustments

## Phase 8 — Creator earnings & withdrawals

*Depends on Phase 7.*

- [ ] Earnings ledger per creator, derived from existing `call_credit` transactions
- [ ] KYC capture and verification (PAN, bank account / UPI)
- [ ] Withdrawal request flow, with a minimum threshold and a cooling period
- [ ] Payout rail integration + reconciliation of payout status
- [ ] Platform commission split, configurable, applied at billing time
- [ ] Admin: approve/reject withdrawals, see payout status, export for accounting
- [ ] Fraud guards — withdrawal velocity limits, mismatch between earnings and payouts

## Phase 9 — Subscriptions & exclusive content

*Depends on Phase 7. Entirely separate section of the app from calling — separate models, separate routes.*

- [ ] Content model: photos/videos owned by a creator, with a moderation state
- [ ] Object storage + signed, expiring URLs (never serve unprotected media URLs)
- [ ] Weekly subscription: purchase, renewal, expiry, cancellation
- [ ] Access control — a non-subscriber must never receive a media URL, not even a broken one
- [ ] Admin: content review queue, approve/reject per item before the profile goes live
- [ ] Creator upload flow with pending state and rejection feedback
- [ ] Subscriber list and subscription earnings for the creator

## Phase 10 — Voice chat rooms

*Depends on Phase 7 (coins) and the SFU decision. Architecturally separate from 1-to-1 calling — don't extend `callHandlers.js`.*

- [ ] Choose and stand up the SFU
- [ ] Room model: create, list, join, leave, capacity, host controls
- [ ] Coin-based entry, charged on join, with a clear refund rule if a room dies
- [ ] Speaker vs. listener roles; mute, kick, and ban controls for the host
- [ ] Live participant list and presence within a room
- [ ] Admin: view active rooms, force-close a room, ban a user
- [ ] Abuse controls — reporting from inside a room

## Phase 11 — AI companion chatbot

*Fully independent of every other phase — can be built in parallel whenever there's capacity.*

Use the official Anthropic Node SDK (`@anthropic-ai/sdk`). Default model `claude-opus-5`
(1M context, $5/M input, $25/M output). Cheaper options if volume demands it — that's a product
call, not a technical one: Sonnet 5 ($2/$10) or Haiku 4.5 ($1/$5).

- [ ] Conversation model — persist per-user chat history
- [ ] Streaming responses (a companion that pauses for 8 seconds feels broken)
- [ ] **Prompt caching on the persona system prompt** — it's resent on every single message, so this is the main cost lever
- [ ] Server-side compaction for long conversations, so history doesn't grow unbounded
- [ ] Per-user rate limiting and a spend cap — this is a metered external cost, unlike everything else in the app
- [ ] Safety: content filtering, a clear "this is an AI" disclosure, and an escalation path
- [ ] Decide monetization — free, coin-gated, or subscription-gated

## Phase 12 — Reports, moderation & admin consolidation

- [ ] User reporting: report a creator, a room, a message, or a piece of content
- [ ] Admin moderation queue with actions — warn, suspend, ban
- [ ] Account suspension enforced across REST, sockets, and calls
- [ ] Audit trail for every admin action (extend the existing `AuthAuditLog`)
- [ ] Admin dashboard: users, creators, earnings, withdrawals, subscriptions, reports in one place
- [ ] Basic analytics — active users, call minutes, revenue by stream

---

## Cross-cutting (grows with every phase)

- [ ] **Admin panel** — currently only bypass numbers and audit logs. Each phase adds a section.
      Worth deciding soon whether it stays a static page or becomes a real SPA; it will not stay
      one HTML file past Phase 8.
- [ ] **Implementation guide** — one guide per feature, as with `auth-otp.md`, so the mobile team
      is never blocked on us.
- [ ] **Tests** — every phase ships with its own suite. Current baseline: 227 tests, 21 suites.
- [ ] **`.env.example`** — every new environment variable gets documented there in the same change.

---

## Open technical debt

- [ ] **Mongo replica set in production.** Billing uses transactions. On a standalone `mongod`
      every tick fails silently and calls go unbilled. Verify the deployed database is a replica set.
- [ ] **Rotate the msg91 auth key.** It was shared in plaintext and has SMS send rights.
- [ ] **WhatsApp OTP** is built but disabled — needs a WABA and a Meta-approved authentication template.
- [ ] **Android SMS autofill** needs a new DLT template containing `<#>` and the app hash.
      DLT approval takes days; start before the mobile team needs it.
- [ ] **Horizontal scaling.** Presence and the call registry are in-process memory. A second
      instance breaks calling. Needs the Redis adapter before scaling out.
