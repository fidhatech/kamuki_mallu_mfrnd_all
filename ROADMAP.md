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
| 🟡 | Creator verification & approval | **Deliberately not a gate** — creators are live from signup; admin can suspend/restore (see Phase 5) |
| ⬜ | Push notifications / incoming-call delivery | Phase 6 |
| 🟡 | Real payments + coins | Phase 7 — **provider seam + dev adapter built in Phase 5**, no real gateway |
| ⬜ | Creator earnings & withdrawals | Phase 8 |
| ✅ | Weekly subscriptions + exclusive content | Done (Phase 5) — brought forward |
| ✅ | 1:1 chat, billed per minute | Done (Phase 5) |
| ✅ | Creator profiles, discovery feed, blocking | Done (Phase 5) |
| ✅ | Media storage (S3) with signed, expiring URLs | Done (Phase 5) |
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
- [x] **Gender in the data model.** ~~Decided in Phase 5:~~ `gender` is an **optional profile field**
      (`female` / `male` / `other`), not part of the role enum. "Female creators, male users" stays a
      product convention. Encoding it into the role would mean a migration the first time the product
      admits an exception, and it would put a protected characteristic into an authorization decision.
- [ ] **Voice rooms need an SFU → blocks Phase 10.** The current WebRTC layer is peer-to-peer,
      which works for 2 people and collapses past ~4. Multi-party rooms need a media server
      (LiveKit, Agora, mediasoup, Janus). Build vs. buy is a cost and ops decision.
- [x] **Content storage.** ~~Resolved in Phase 5:~~ S3 with presigned direct upload and download,
      per-kind limits.
- [x] **Who moderates, and how fast?** ~~Answered by product decision:~~ **nobody, up front.**
      Moderation is reactive — everything publishes immediately and an admin takes down what is
      bad afterwards. This was chosen over a review queue because an unstaffed queue means an
      empty app. **The trade-off to keep in view: unreviewed photos and videos from strangers are
      publicly visible the moment they upload.** Revisit when volume or an app-store review makes
      it a problem; the `pending` states are already in place for it.
- [ ] **Payout compliance → blocks Phase 8.** Paying creators real money in India needs KYC
      (PAN, bank verification) and a payout rail (RazorpayX, Cashfree Payouts). TDS/GST treatment
      is an accounting question, not an engineering one — get an answer before building.

---

## Phase 5 — Creator platform ✅ *shipped*

*Grew well past "verification & approval": the phase turned the calling utility into the product.
Spec: `.claude/docs/superpowers/specs/2026-09-05-creator-platform-design.md`.*

- [x] State machine on the creator profile — **but default-allow**: `approved` from signup,
      `rejected` only when an admin suspends. `unverified` / `pending` are kept in the enum so a
      real pre-publication queue can be switched on later with no migration
- [x] Voice-sample upload endpoint + storage (records the sample; does not gate going live)
- [x] `call:initiate` refuses a suspended creator, with a clear client-facing reason
- [x] Hide suspended creators from `GET /api/providers` and from `GET /api/creators`
- [x] Admin: list creators and posts, suspend/restore and takedown/restore with a reason,
      voice sample played inline
- [ ] **Notify the creator when they are suspended or restored** — needs push (Phase 6). The
      state and the reason are on `GET /api/provider/me` today, so the app shows it on next open
- [ ] **Pre-publication review** — deferred by product decision (see below)

Also delivered in the same phase:

- [x] Rich creator profiles: photos, bio, languages, categories, gender, age
- [x] Four creator-set prices, per-feature `open` / `subscribers_only` access, availability toggles
- [x] `accessService` — one verdict for every paid interaction, with an exhaustive truth table
- [x] `sessionBillingService` — per-minute billing extracted and shared by calls and chat
- [x] Media pipeline: presigned direct-to-S3 upload/download, per-kind limits, 24h chat expiry
- [x] Content posts: public / subscribers / paid, permanent or timed unlocks, entitlement everywhere
- [x] Weekly subscriptions: purchase, cancel, renew, subscriber list
- [x] 1:1 chat over Socket.IO, billed per minute as a timed session, with attachments
- [x] Discovery feed with filters, sorts and cursor pagination
- [x] User-level blocking, symmetric and immediate
- [x] Top-up provider seam with a dev-only adapter (no real gateway — see Phase 7)
- [x] Admin content moderation queue + platform stats
- [x] Frontend guides: `creator-profiles.md`, `content-and-subscriptions.md`, `chat.md`, `media-uploads.md`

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

## Phase 9 — Subscriptions & exclusive content ✅ *shipped early, in Phase 5*

*Was scheduled after payments; built in Phase 5 instead, because chat and content share the
same entitlement and media machinery and splitting them would have meant building it twice.
Subscriptions are paid in wallet credits, so they never needed the payment rail.*

- [x] Content model: photos/videos owned by a creator, with a moderation state
- [x] Object storage + signed, expiring URLs (never serve unprotected media URLs)
- [x] Weekly subscription: purchase, renewal, expiry, cancellation
- [x] Access control — a non-subscriber never receives a media URL, not even a broken one
- [x] Admin: content list with takedown/restore per item (reactive, not pre-publication)
- [x] Creator upload flow with pending state and rejection feedback
- [x] Subscriber list and subscription earnings for the creator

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

*Phase 5 shipped reactive takedown only. This phase is where real moderation lands, if it is
wanted: a pre-publication review queue (the `pending` enum values already exist for it), plus
user reporting, which does not exist at all today.*

- [ ] **Pre-publication review queue** — flip the defaults back to `pending` and staff it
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
- [ ] **Tests** — every phase ships with its own suite. Current baseline: **589 tests, 35 suites**.
- [ ] **`.env.example`** — every new environment variable gets documented there in the same change.

---

## Open technical debt

- [ ] **Mongo replica set in production.** Billing uses transactions. On a standalone `mongod`
      every tick fails silently and calls go unbilled. Verify the deployed database is a replica set.
- [ ] **Rotate the msg91 auth key.** It was shared in plaintext and has SMS send rights.
- [ ] **Set `NODE_ENV=production` on Render.** Until it is set, the dev-only `/api/seed/*` routes are
      publicly reachable on the live API — anyone can create an admin account or mint unlimited
      wallet credits. It also keeps the dev top-up provider disabled, which is a second reason.
- [ ] **Notify creators of an approval or rejection** — carried over from Phase 5, needs push (Phase 6).
- [ ] **WhatsApp OTP** is built but disabled — needs a WABA and a Meta-approved authentication template.
- [ ] **Android SMS autofill** needs a new DLT template containing `<#>` and the app hash.
      DLT approval takes days; start before the mobile team needs it.
- [ ] **Horizontal scaling.** Presence, the call registry and the chat session registry are all
      in-process memory. A second instance breaks calling and chat. Needs the Redis adapter before
      scaling out.
- [ ] **Chat media deletion is best-effort ~24h.** The API stops serving an expired attachment exactly
      on time, but the S3 lifecycle rule sweeps daily, so the object may survive ~48h. If
      "disappears in 24 hours" ever becomes user-facing copy, that needs a scheduled worker.
      See `infra/s3/README.md`.
