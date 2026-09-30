# Handoff — RazorpayX creator payouts: not started, fully scoped

Last updated: 2026-09-16. Meant to be read cold, in a fresh session with no prior context.
This is a **task briefing**, not a "what shipped" report — nothing described below exists in
the backend yet, except the index audit noted right below. Start by reading the four "read
first" files, then build.

See also `HANDOFF-FIREBASE-NOTIFICATIONS.md` — also not started, independent of this task with
one link: its "withdrawal settled/rejected" notification type needs a hook into whatever status
transition this task ends up building (the `paid`/`rejected` transition on the withdrawal
request). Doesn't block starting either task first; just keep that hook point in mind if you
land this one first.

## Unrelated but done since this was written: DB indexing audit (2026-09-16, commit `112a665`)

Not part of this task, but relevant to it: every model was just audited against its actual
query/aggregate call sites (not guessed). Two real gaps were found and fixed, both on
collections this task will also read/write heavily:

- `WalletTransaction` — every aggregate against it filters by `type` (getEarnings, admin
  platform stats, analytics, both insights leaderboards), several with no `userId` at all, and
  it had no index including `type`. Added `{ type, createdAt }` and
  `{ userId, type, createdAt }`. Also **removed** its `{ walletId, createdAt }` index — nothing
  in the codebase ever queried by `walletId`, pure write-cost dead weight on the single
  busiest collection in the app.
- `Call`, `ChatSession`, `User` — the admin analytics time series filters each by `createdAt`
  alone (no other equality field), and none had a plain `createdAt` index. Added one to each.
- New migration `ensureWalletTransactionIndexes()` in `backend/src/config/indexes.js`, wired
  into `backend/src/index.js`'s startup sequence right after `ensureUserIndexes()` — needed
  because Mongoose's default `autoIndex` only ever *adds* newly-declared indexes, it never
  drops one removed from the schema (same reason `ensureUserIndexes()` already existed for a
  different legacy-index problem).

**Why this matters for this task**: whatever new collection(s) you add here (a
`WithdrawalRequest`/`Payout` model, a `PayoutMethod` model, a policy/settings doc) need the
same discipline applied from the start — index for the actual query shape the admin console's
request queue and the creator's own history list will use (status filter + cursor pagination
on `createdAt`, at minimum — mirror `PaymentOrder`'s `{ userId, createdAt }` index and the
`status`-filtered admin list pattern), not added reactively later. If you add a `type`-like or
`status`-like field that admin dashboard aggregates will filter by platform-wide (no userId),
learn from the `WalletTransaction` gap above and index it from day one instead of waiting for
someone to notice a collection scan.

## What this task is

Creators earn credits (calls, chat, content, subscriptions) that today just accumulate in
their `Wallet.balance` with no way to turn them into real money. This task adds that: a
creator requests a payout, an admin approves it, and RazorpayX Payouts actually moves the
money to their bank account or UPI id — end to end, admin-console included, built to the same
robustness bar as the wallet top-up work (see "The pattern to mirror" below).

**Architecture decisions already made** (the user answered these directly — do not re-litigate
them, just implement):

1. **Approve = send.** There is no separate "approve" then "send payout" step. One admin
   action moves a request from `pending` straight to calling RazorpayX (idempotency-keyed) —
   whatever RazorpayX's own async status lands as afterward is tracked separately. RazorpayX's
   own dashboard still has its own approval workflow for large amounts as a second real-world
   safety net, so this isn't the only gate that exists.
2. **Payout methods are verified via RazorpayX's Fund Account Validation API** (automated
   penny-drop-style check) when a creator adds one — not manual admin eyeballing. This costs a
   small fee per validation call; that's an accepted tradeoff for confidence the account is
   real before the first real payout hits it.
3. **Provider seam, mirroring the topup work exactly**: a `manual` adapter (admin marks a
   request paid by hand — e.g. did a NEFT transfer outside the system, no RazorpayX call at
   all) and a `razorpayx` adapter (fully automated). This matters because a RazorpayX account
   (a RazorpayX *current account*, separate from the standard Razorpay Payments account
   already used for top-ups) can take real-world days to get approved/KYC'd — the `manual`
   provider is what lets withdrawals ship and work *before* that approval lands, exactly the
   role `dev` played for top-ups before Razorpay was wired in.
4. **The withdrawal policy (minimum payout, credit→INR rate, platform fee) is an
   admin-editable DB setting**, not a hardcoded constant — mirror the `PaymentGatewaySetting`
   pattern (a runtime toggle editable from the admin console, no redeploy needed). Sensible
   defaults ship; the admin tunes them after launch. You do not need real numbers from the
   user to start — pick reasonable defaults (e.g. `minimumCredits: 500`, some `creditToMinor`
   consistent with the topup packages' rate, `feeMinor: 0` to start) and note in the PR that
   these are meant to be tuned via the console, not treated as final.

## Read first (in this order)

1. **`frontend/BACKEND_REQUIREMENTS.md`**, section "Gap 1 — Creator withdrawals" — the
   contract the Flutter app is *already built and wired against*. This is your starting
   contract; deviate from it only where RazorpayX's real semantics force a change, and if you
   do, update the four Flutter files below to match.
2. **The four existing Flutter files** (fully built, currently inert behind a flag — read
   them, don't rewrite them unless the contract must change):
   - `frontend/lib/data/models/withdrawal_model.dart` — `WithdrawalStatus`, `PayoutMethod`,
     `WithdrawalRequest`, `WithdrawalPolicy` (all with `fromJson`).
   - `frontend/lib/data/repositories/withdrawal_repository.dart` — the exact endpoints/shapes
     expected: `GET .../withdrawals/policy`, `GET/POST /api/provider/me/payout-methods`,
     `POST/GET /api/provider/me/withdrawals`.
   - `frontend/lib/controllers/withdrawal_controller.dart` — note `withdrawable = balance −
     held` (held = credits locked in `pending`/`approved` requests) and the validation rules
     already written against server-supplied policy.
   - `frontend/lib/views/creator_console/withdraw_view.dart` — the UI, currently showing an
     honest "not live yet" state via `AppConfig.withdrawalsEnabled = false` in
     `frontend/lib/core/config/app_config.dart`. Flipping that flag to `true` (once the
     backend and a payout method screen exist) is the last step of this task, not the first.
3. **`backend/src/services/providerProfileService.js`'s `getEarnings`** — `wallet.balance` is
   exactly the number a payout request debits against; this is where the creator's earnings
   endpoint already lives (`GET /api/provider/me/earnings`, mounted via
   `backend/src/routes/provider.route.js` under `requireRole("service_provider")`). New
   creator-facing payout endpoints belong in that same router/controller
   (`provider.route.js`/`provider.controller.js`), in a new `payoutService.js` — not crammed
   into `providerProfileService.js`.

## The pattern to mirror

The wallet top-up work (commits `5270e6b` and `c51746f` on `main`, backend files under
`src/services/topup/`) is the reference implementation for robustness on this project. Payouts
should follow the same shape:

- **Provider registry**: `backend/src/services/topup/providers/{index,dev,razorpay}.js` →
  mirror as `backend/src/services/payout/providers/{index,manual,razorpayx}.js`. Same
  containment rule: only `razorpayx.js` ever imports whatever RazorpayX SDK/HTTP client you
  use or reads its keys.
- **A settings model for the runtime toggle**: `backend/src/models/PaymentGatewaySetting.js` →
  either reuse it with a different `provider` value (`"payout"`?) or add a sibling
  `PayoutSetting.js` holding `{ provider: "manual"|"razorpayx", policy: {...} }`. Whichever you
  pick, the admin console must be able to flip it with no backend restart, exactly like the
  test/live toggle.
- **An order-equivalent model**: `backend/src/models/PaymentOrder.js` → a new
  `WithdrawalRequest.js` (or `Payout.js`) model. Needs, at minimum: `userId`, `credits`,
  `amountMinor`, `currency`, `payoutMethodId`, `provider`, `providerPayoutId`, `status`
  (`pending|processing|paid|rejected|cancelled|failed` — reconcile this enum against the
  client's `WithdrawalStatus` and update whichever side is wrong), `rejectionReason`,
  `requestedAt`/`settledAt` timestamps, and — learn from the mode-pinning bug I caught and
  fixed in the topup work — whichever provider-mode concept RazorpayX ends up needing (if any)
  must be **pinned on the request at creation time**, never re-resolved from "whatever is
  active now" at settlement time.
- **Idempotent webhook handling**: `backend/src/services/topupService.js`'s `claimAndCredit` —
  a conditional `findOneAndUpdate` that only the FIRST caller to move a record out of its
  pending state succeeds, so a replayed or racing webhook is always a safe no-op. Payouts need
  the mirror image: the *first* successful transition into a terminal state
  (`paid`/`failed`/`rejected`) is what returns held credits or leaves them debited — never
  double-refund a hold.
- **Raw-body webhook signature verification**: `backend/src/app.js` already captures
  `req.rawBody` via `express.json({ verify })` — reuse it. RazorpayX payout webhooks
  (`payout.processed`, `payout.reversed`, `payout.rejected`, `payout.failed`, if those are
  still the current event names — **verify against RazorpayX's current webhook docs, don't
  assume**) need the same HMAC-signature-over-raw-bytes treatment as
  `razorpay.js`'s `parseWebhook` — timing-safe comparison, non-negotiable.
- **A Mongo transaction for the money-moving step**: `topupService.refundOrder` — wallet debit
  + request-status transition inside one `session.withTransaction`, exactly what "hold on
  request, release on reject" needs here too.
- **Test approach**: `backend/tests/razorpayProvider.test.js` (mocks the RazorpayX SDK/HTTP
  client at the module boundary, exercises real HMAC signature logic with no network) and
  `backend/tests/razorpayTopupApi.test.js` (mocks the whole provider file, tests routing/
  wiring/idempotency through supertest). Do the same split here. `jest.config.mjs` already
  caps `maxWorkers` at 50% for exactly the reason a new money-moving transactional suite would
  otherwise fight over — use `tests/helpers/testDbReplSet.js` for anything touching a
  transaction.
- **Admin console**: `admin-console/app/payments/page.tsx` (mode switch with a confirm dialog,
  cursor-paginated order table, refund action) is the template for a new
  `admin-console/app/payouts/page.tsx` — a request queue (pending/processing/paid/rejected
  filters), an approve action (which is also "send", per decision #1 above — consider a
  confirmation dialog before it, since unlike topups this moves money OUT), a reject action
  with a required reason (mirrors creator-suspend's reason-required `Dialog` pattern in
  `admin-console/app/creators/page.tsx`), a policy editor for minimum/rate/fee, and the
  manual/razorpayx provider toggle. Add the new page to `NAV` in
  `admin-console/components/AppShell.tsx`.

## Edge cases this needs to cover (non-exhaustive, but don't ship without these)

- **Insufficient balance** at request time → 402 (per the existing contract), no hold created.
- **Unverified payout method** → 409 (per the existing contract) — a request must never be
  accepted against a method that hasn't passed Fund Account Validation.
- **Concurrent double-request** racing the same balance: the debit-and-hold must be atomic
  (same conditional-update-on-Wallet pattern `walletService.applyTransaction` already uses for
  every other debit) so two simultaneous requests can't both succeed against a balance that
  only covers one.
- **Rejection/cancellation returns the hold** — a `withdrawal_refund`-style credit (new
  `WalletTransaction` type; add it to the enum in `backend/src/models/WalletTransaction.js`
  alongside `topup_reversal`) — idempotently, in case a reject is retried.
- **RazorpayX webhook never arrives** (the realistic failure mode: network blip, RazorpayX
  incident) — the admin console needs a way to see a `processing`-stuck request and manually
  reconcile it, ideally by polling RazorpayX's own "fetch payout" API rather than only waiting
  on the webhook. Don't build a system that can only ever learn a payout's outcome once.
- **RazorpayX rejects/reverses a payout after initially accepting it** (bad account, name
  mismatch despite validation, compliance hold) — must return the hold to the wallet, exactly
  like an admin rejection, and the admin needs to see why (`rejectionReason`).
- **The RazorpayX account itself has insufficient funds** to fund payouts — this is a real
  operational failure mode, not a per-request bug. Decide whether that surfaces as an
  immediately-failed payout (with the hold returned) and make sure it's loud in logs — a
  silent stuck queue of payouts is the worst outcome here.
- **Minimum payout / integer credits** — same rule as everywhere else in this codebase:
  credits and amounts are integers, `applyTransaction` rejects a fractional amount, validate at
  the API boundary, not just at the ledger.
- **INR only**, same as top-ups — don't add multi-currency handling nobody asked for.
- **Audit logging**: new `AuthAuditLog` actions for admin approve/send, reject, and any policy
  or provider-mode change — add them to the enum in `backend/src/models/AuthAuditLog.js` and
  to `admin-console/lib/auditLog.ts`'s `ACTION_LABELS`, same as `admin_razorpay_mode_change`/
  `admin_topup_refund` were added in the topup work.

## Things to verify before designing the RazorpayX integration (do this first, as a quick spike)

RazorpayX Payouts is a different product from the Razorpay Payments API already integrated for
top-ups, with its own auth/account model. Confirm current specifics against RazorpayX's actual
docs before writing code — don't assume based on how the Payments side worked:

- Whether RazorpayX Payouts authenticates with the *same* `key_id`/`key_secret` pair as
  Razorpay Payments (scoped by an `account_number` identifying the RazorpayX virtual account
  to pay from) or needs its own separate key pair — this determines what new env vars
  (`.env.example` needs updating either way, per this repo's convention) actually look like.
- The current Contacts → Fund Accounts → Payouts API flow and exact endpoint paths.
- The current webhook event names for payout status changes, and the exact webhook signature
  header/algorithm (Razorpay Payments used `X-Razorpay-Signature` with HMAC-SHA256 over the
  raw body — RazorpayX likely matches, but confirm).
- Whether Fund Account Validation is synchronous or itself webhook/poll-based.
- Whether a RazorpayX account needs separate business KYC/activation from the standard
  Razorpay Payments account already in use (this is what motivates the `manual` provider
  fallback — confirm the activation timeline expectation with the user if it matters to
  sequencing).

## Environment note that will save you time

Flutter **is** installed on this machine, just not on `PATH` — it's at
`~/development/flutter/bin`. Run `export PATH="$HOME/development/flutter/bin:$PATH"` (or
prefix commands with the full path) before `flutter pub get` / `flutter analyze` / `flutter
test`. Don't conclude Flutter isn't available from a bare `which flutter` — check that path
first. Backend tests run the normal way (`cd backend && npm test`, `npm run lint`).

## Conventions to not forget (from `CLAUDE.md`, easy to miss)

- New endpoints need `@swagger` JSDoc blocks directly above each route (that's how `/api-docs`
  is generated) — see any route in `wallet.route.js` or `admin.route.js` added in the topup
  work for the exact format.
- `.env.example` must gain a comment explaining what breaks without each new variable.
- Cursor pagination on the payout-request list endpoints, never offset — `utils/cursor.js`.
- Tests never hit the network — mock the RazorpayX-importing file at the module boundary,
  exactly like `msg91.js`/`s3.js`/`razorpay.js` are mocked today.
- Money movement (the hold, the release, the eventual settlement bookkeeping) needs
  `tests/helpers/testDbReplSet.js`, not the standalone `testDb.js` helper.
