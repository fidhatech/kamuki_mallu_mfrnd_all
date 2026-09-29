# RazorpayX creator payouts — design

Date: 2026-09-29

## Why

Creators earn credits (calls, chat, content, subscriptions) that today only accumulate in
`Wallet.balance`. This adds the other half: a creator requests a payout, an admin sends it
(RazorpayX Payouts moves real money to a bank account/UPI id), tracked to settlement — built to
the same robustness bar as the wallet top-up work (commits `5270e6b`, `c51746f`).

Source of truth for scope: `HANDOFF-RAZORPAYX-PAYOUTS.md` at the repo root. Its four
architecture decisions are taken as given, not re-litigated:
1. Approve = send (one admin action moves `pending` straight to the provider call).
2. Payout methods are verified via RazorpayX Fund Account Validation (FAV), not manual review.
3. Provider seam: `manual` (admin marks paid by hand) + `razorpayx` (fully automated).
4. Withdrawal policy (minimum, credit→INR rate, fee) is an admin-editable DB setting.

Contract source: `frontend/BACKEND_REQUIREMENTS.md` Gap 1, and the four already-built,
currently-inert Flutter files (`withdrawal_model.dart`, `withdrawal_repository.dart`,
`withdrawal_controller.dart`, `withdraw_view.dart`) — read, not rewritten, except where this spec
requires a contract change (see "Status enum reconciliation" below).

## RazorpayX Payouts — verified against current docs (2026-09-29)

Not assumed — checked, since RazorpayX Payouts is a different product from the Razorpay Payments
API already integrated for top-ups:

- **Auth**: same `key_id`/`key_secret` pair model as Payments (an existing Razorpay merchant can
  reuse their key pair), scoped per-call by an `account_number` — the RazorpayX virtual/current
  account to pay from. This is a *separate* value from the key pair, obtained from the RazorpayX
  dashboard's Banking section. We still provision dedicated env vars (not the Payments pair)
  because RazorpayX account activation/KYC is a separate, slower-moving approval — exactly the
  reason decision #3 above wants a `manual` fallback in the first place.
- **Create payout**: `POST /v1/payouts` with `account_number`, `fund_account_id`, `amount`
  (paise), `currency`, `mode` (`NEFT`/`IMPS`/`UPI`/`RTGS`, **upper case — case-sensitive**),
  `purpose`, `queue_if_low_balance`, `reference_id`, `narration`. An `X-Payout-Idempotency`
  header (Razorpay's Idempotency-Key mechanism) is **mandatory** on every payout create call as
  of March 2025 — we key it off `WithdrawalRequest._id`, so a retried send is provably a no-op
  rather than a second payout.
- **Payout states**: `queued → pending → rejected` OR `queued → initiated → processing →
  processed → reversed`. `failed` can also terminate directly. Terminal states: `processed`,
  `reversed`, `rejected`, `failed`. `queued`/`pending`/`initiated`/`processing` are all
  in-flight. `processed` can *later* move to `reversed` (bank-side reversal after the fact) — a
  second terminal transition our idempotency guard must allow exactly once.
- **Webhooks**: `payout.queued`, `payout.pending`, `payout.rejected`, `payout.initiated`,
  `payout.processing`, `payout.processed`, `payout.reversed`, `payout.failed`,
  `payout.downtime.started/resolved`. Signature: identical scheme to Payments —
  `X-Razorpay-Signature`, HMAC-SHA256 over the **raw** body, verified with a webhook secret
  independent of the key pair. `razorpay.js`'s `parseWebhook`/timing-safe-compare logic is
  reused verbatim, just against a different secret and event-name table.
- **Fund Account Validation**: synchronous in the overwhelming majority of cases (RazorpayX
  itself documents "most... status moves to completed instantaneously"), but the API is still
  request-then-poll shaped (a `fund_account.validation` object with a `status`) — so
  `payoutMethodService` treats it as "usually synchronous, always poll-capable": one immediate
  fetch after creating the validation, falling back to `pending` if RazorpayX hasn't resolved it
  in that window (rare), resolved later by the same reconciliation poll the payout webhook
  fallback uses. **Not available in test mode** — there is no sandbox equivalent, which is the
  concrete reason `manual` is a real operating mode and not just a placeholder: FAV literally
  cannot be exercised against a fake account.
- **Fee**: FAV is billed per call by RazorpayX — accepted cost per decision #2, not re-litigated.

Sources: `razorpay.com/docs/api/x/payouts/`, `razorpay.com/docs/webhooks/payouts/`,
`razorpay.com/docs/x/payouts/states-life-cycle/`, `razorpay.com/docs/x/fund-account-validation/api/`,
`razorpay.com/docs/x/apis/`.

## Status enum reconciliation

The Flutter model's `WithdrawalStatus` (`pending, approved, paid, rejected, cancelled, unknown`)
predates decision #1 (no separate approve step) and predates knowing RazorpayX's real state
machine. Resolved enum, used everywhere (DB, API, both clients):

```
pending     — created, credits held, awaiting admin action
processing  — admin sent it; RazorpayX has it but hasn't reached a terminal state
paid        — RazorpayX processed (settled) — money is in the creator's account
rejected    — admin declined before sending (reason required, credits refunded)
failed      — RazorpayX rejected/reversed/failed it after sending (reason captured off the
              webhook, credits refunded) — distinct from `rejected` because *who* declined it
              and *when* differ, and the admin console needs to tell those apart
cancelled   — creator cancelled while still `pending` (credits refunded)
```

`approved` is removed (there is no such state — approving *is* sending). This requires updating
`withdrawal_model.dart` (`WithdrawalStatus` enum + `_HistoryRow` label switch in
`withdraw_view.dart`) and `withdrawal_controller.dart`'s `held` getter (currently
`pending || approved`; becomes `pending || processing`). Everywhere else in both docs this spec
uses the six values above.

## Data model (`backend/src/models/`)

### `PayoutMethod.js` (new)

```js
{
  userId: ObjectId (ref User, required, indexed),
  type: "bank_account" | "upi" (required),
  label: String (required),       // masked for display — "•••• 4821" / "name@bank"
  detailsSealed: String (required), // secretBox.seal(JSON.stringify(raw details)) — account
                                     // number/IFSC or VPA. Never returned by any API response.
  verified: Boolean (default: false),
  isDefault: Boolean (default: false),
  provider: "manual" | "razorpayx" (required), // which provider validated this method — pinned
                                                 // at creation, same reasoning as PaymentOrder.mode
  providerContactId: String,       // razorpayx only
  providerFundAccountId: String,   // razorpayx only
  validationStatus: "pending" | "completed" | "failed", // razorpayx only; manual jumps straight
                                                          // to verified: true, validationStatus
                                                          // is meaningless for it and left unset
  validationRef: String,           // razorpayx fund_account.validation id, for the reconcile poll
}
```
Indexes: `{ userId: 1, createdAt: -1 }` (list), `{ userId: 1, isDefault: 1 }` (unique partial,
`isDefault: true` — at most one default per creator, same shape as the subscription partial
unique index).

### `WithdrawalRequest.js` (new)

```js
{
  userId: ObjectId (ref User, required, indexed),
  credits: Number (required, min: 1),
  amountMinor: Number (required, min: 0),
  currency: String (required, default: "INR"),
  payoutMethodId: ObjectId (ref PayoutMethod, required),
  payoutMethodLabel: String (required), // snapshotted at request time — a method can be
                                          // edited/removed later without corrupting history
  provider: "manual" | "razorpayx" (required), // pinned at creation — never re-resolved from
                                                 // "whatever is active now" at settlement, same
                                                 // rule PaymentOrder.mode already follows
  providerPayoutId: String,        // razorpayx payout id (pout_...)
  status: "pending"|"processing"|"paid"|"rejected"|"failed"|"cancelled" (required, default: "pending"),
  rejectionReason: String,         // required to set on reject/fail, per the reason-required UX
  requestedAt: Date (default: now),
  settledAt: Date,                 // set on paid/rejected/failed/cancelled
  idempotencyKey: String (required, unique), // WithdrawalRequest._id.toString(), computed at
                                               // creation, sent as X-Payout-Idempotency
}
```
Indexes: `{ userId: 1, createdAt: -1 }` (creator's own history, mirrors `PaymentOrder`),
`{ status: 1, createdAt: -1 }` (admin queue filter — platform-wide, no userId, same lesson as
the `WalletTransaction` gap the recent index audit fixed), `{ provider: 1, providerPayoutId: 1 }`
unique partial (webhook lookup, mirrors `PaymentOrder`'s `providerOrderId` index).

### `PayoutSetting.js` (new)

```js
{
  provider: "manual" | "razorpayx" (required, unique — singleton-per-provider like
                                     PaymentGatewaySetting, but there is only ever one row here:
                                     the currently active provider, not "one row per provider
                                     that could be active"),
}
```
Kept as its own tiny collection (not reusing `PaymentGatewaySetting`) because payouts have no
test/live split — RazorpayX FAV literally does not run in test mode, so `manual` fills the role
"test mode" plays for top-ups: the safe default with no real money movement. Policy lives in a
second, always-one-row collection:

### `PayoutPolicy.js` (new, singleton)

```js
{
  minimumCredits: Number (default: 500),
  creditToMinor: Number (default: 100),  // 1 credit = ₹1.00 by default, consistent with the
                                          // topup packages' ~99 paise/credit ballpark
  currency: String (default: "INR"),
  feeMinor: Number (default: 0),
  updatedBy: ObjectId (ref User),
}
```
Single document (`findOneAndUpdate({}, ..., {upsert: true})`), same access pattern as
`PaymentGatewaySetting`. Defaults are placeholders per the handoff — noted in the PR as
admin-console-tunable, not final numbers.

### `WalletTransaction.js` (modify)

Add two enum values: `withdrawal_debit` (the hold, applied at request time — negative amount),
`withdrawal_refund` (rejection/failure/cancellation returns it — positive amount). No new index
needed; the existing `{ userId, type, createdAt }` and `{ type, createdAt }` indexes already
cover these like every other type.

### `AuthAuditLog.js` (modify)

Add: `admin_payout_send`, `admin_payout_reject`, `admin_payout_reconcile`,
`admin_payout_provider_change`, `admin_payout_policy_change`.

## `backend/src/utils/secretBox.js` (modify — domain separation)

Today `getKey()` hardcodes `"fidha-otp-v1"` as the HKDF `info` string, so any second consumer
would silently derive the *same* key as OTP codes — defeating the domain separation the file's
own comment claims. Parameterize it:

```js
const getKey = (domain = "fidha-otp-v1") => {
  const explicit = process.env.OTP_ENCRYPTION_KEY;
  if (explicit) { /* unchanged */ }
  const base = process.env.JWT_SECRET;
  if (!base) throw new Error("Set OTP_ENCRYPTION_KEY or JWT_SECRET to encrypt secrets");
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(base), Buffer.alloc(0), domain, 32));
};
export const seal = (plaintext, domain) => { /* pass domain to getKey */ };
export const open = (sealed, domain) => { /* pass domain to getKey */ };
```
Every existing call site (`otpService.js`) keeps working unchanged (default domain preserved).
`payoutMethodService` calls `seal(JSON.stringify(details), "fidha-payout-v1")` /
`open(sealed, "fidha-payout-v1")`.

## Provider seam (`backend/src/services/payout/providers/`)

Mirrors `services/topup/providers/` exactly.

- **`index.js`**: registry (`{ manual, razorpayx }`), `getProvider(name = process.env.PAYOUT_PROVIDER || "manual")`, `availableProviders()`.
- **`manual.js`**: `name = "manual"`. `isConfigured()` always `true`. `validateFundAccount()`
  returns `{ verified: true }` immediately (no external call — nothing to validate against).
  `sendPayout()` throws — manual payouts are never "sent" through a provider call, the admin
  action for `manual` skips straight to marking `processing`/`paid` by hand (see endpoints
  below). No webhook parsing (no webhook exists for a manual payout).
- **`razorpayx.js`**: the only importer of the RazorpayX HTTP client (using `razorpay` npm SDK's
  `payouts`/`fundAccount`/`contacts` resources — already a dependency via the Payments
  integration). Owns: `isConfigured()` (checks `RAZORPAYX_KEY_ID/SECRET/ACCOUNT_NUMBER`),
  `createContactAndFundAccount({ userId, type, details })` → `{ contactId, fundAccountId }`,
  `validateFundAccount({ fundAccountId })` → `{ status, validationRef }` (one immediate fetch;
  `pending` is a valid, non-error return), `sendPayout({ withdrawalId, fundAccountId,
  amountMinor, currency, idempotencyKey })` → `{ providerPayoutId, status }` (the
  `X-Payout-Idempotency` header goes here), `fetchPayout({ providerPayoutId })` → `{ status,
  failureReason }` (used by the reconcile endpoint), `parseWebhook({ rawBody, headers })` → `{
  providerPayoutId, status, failureReason }` (same HMAC verification code path as
  `razorpay.js`, different secret + event table).

## `backend/src/services/payoutMethodService.js` (new)

`list(userId)`, `add(userId, { type, details })` — validates `type`, seals `details`, if
provider is `razorpayx` calls `createContactAndFundAccount` then `validateFundAccount`
synchronously inline (sets `verified`/`validationStatus` from the immediate result); if `manual`,
sets `verified: true` immediately. `label` is derived from `details` at creation (last 4 digits /
masked VPA), never derived from `detailsSealed` after the fact (nothing ever re-opens the seal
except the one payout-send call site that needs the real number).

## `backend/src/services/payoutService.js` (new)

Mirrors `topupService.js`'s shape:

- `getPolicy()` → the singleton `PayoutPolicy` plus `available` (provider configured).
- `createRequest(userId, { credits, payoutMethodId })`: validates `credits` is a positive
  integer `>= policy.minimumCredits`; loads the `PayoutMethod`, 404 if not owned, **409 if not
  `verified`**; computes `amountMinor = policy.payoutMinorFor(credits)`; debits-and-holds via
  `walletService.applyTransaction(userId, "withdrawal_debit", -credits, requestId)` — **402
  bubbles up automatically** from `applyTransaction`'s existing insufficient-balance path,
  exactly like the handoff's edge case list requires, no separate balance check needed; creates
  the `WithdrawalRequest` row with `status: "pending"`, snapshotting `payoutMethodLabel` and
  pinning `provider` from the active `PayoutSetting`. The wallet debit and the request-row create
  happen inside one `session.withTransaction`, same pattern as `refundOrder`.
- `listHistory(userId, { cursor, limit })` — cursor-paginated, own rows only.
- `listAdmin({ cursor, limit, status })` — cursor-paginated, platform-wide, filterable.
- `send(requestId, adminId)` (**approve = send**, decision #1): 409 if not `pending`. If provider
  is `manual`: conditional transition straight to `status: "processing"` (an admin still marks it
  `paid` by hand once the transfer is actually done — manual money movement is not instant just
  because there's no API call). If `razorpayx`: opens the sealed `PayoutMethod` details only
  long enough to have already created its fund account (done at `add()` time, not here — this
  call never touches raw details, only `fundAccountId`), calls `sendPayout` with the
  idempotency key, conditionally transitions `pending → processing` with `providerPayoutId` set.
  A `sendPayout` provider error (502) leaves the request `pending` (nothing was sent) so it's
  simply retryable — no manual reconciliation needed for a request that never left our system.
- `markManualPaid(requestId, adminId)`: manual-provider-only, `processing → paid`, `settledAt`
  set. 400 if request's `provider !== "manual"` or `status !== "processing"`.
- `reject(requestId, adminId, reason)`: `pending → rejected` only (post-send rejections are
  `failed`, not `rejected` — see enum above), requires non-empty `reason`, refunds the hold via
  `applyTransaction(userId, "withdrawal_refund", +credits, requestId, session)` in the same
  transaction as the status flip.
- `applyTerminalOutcome(requestId, { status, providerPayoutId, failureReason })`: the shared
  idempotent core both the webhook and the reconcile poll call — a conditional
  `findOneAndUpdate({ _id, status: "processing" }, { status, ... })` that only the *first*
  caller to land the terminal transition succeeds on (mirrors `claimAndCredit`); on `failed`,
  refunds the hold in the same transaction; on `paid`, no wallet movement (the hold already
  represents the spent credits — they don't come back). A second caller (a replayed webhook, or
  the reconcile poll racing an in-flight webhook) is a no-op, exactly like a replayed topup
  webhook.
- `reconcile(requestId, adminId)`: admin-triggered — for a `processing` `razorpayx` request,
  calls `fetchPayout`, then feeds the result through `applyTerminalOutcome` if it's now terminal
  (no-op if RazorpayX still reports it in-flight). This is the "webhook never arrives" escape
  hatch the handoff requires — the admin console surfaces a "Reconcile" button on any
  `processing` row, not a background sweep (no cron in this codebase; a manual trigger is the
  right scope here — an automatic poller is future work if stuck rows turn out to be common).
- `handleWebhook(payload, { rawBody, headers })`: `parseWebhook` → `applyTerminalOutcome`.
  Any non-terminal event (`payout.queued`, `.pending`, `.initiated`, `.processing`) is
  acknowledged and ignored — the row is already `processing`, nothing to update yet.
- Admin settings: `getSettings()` / `setProvider(provider, adminId)` / `getPolicySettings()` /
  `setPolicy(policy, adminId)` — same shape as `getAdminPaymentSettings`/`setAdminPaymentMode`.

## Endpoints

Creator-facing, added to `backend/src/routes/provider.route.js` +
`backend/src/controllers/provider.controller.js` (new `payoutMethodService`/`payoutService`
imports), under the existing `requireRole("service_provider")` middleware:

```
GET  /api/provider/me/withdrawals/policy
GET  /api/provider/me/payout-methods
POST /api/provider/me/payout-methods
POST /api/provider/me/withdrawals
GET  /api/provider/me/withdrawals?cursor=&limit=
```
Exactly the contract in `BACKEND_REQUIREMENTS.md` Gap 1 / `api_constants.dart`.

Admin, new `backend/src/routes/adminPayouts.route.js` mounted from `routes/index.js` alongside
the existing admin router (or added directly into `admin.route.js`/`admin.controller.js` —
implementation plan decides based on that file's current size), same
`requireAuth, requireRole("admin")` guard as every other admin route:

```
GET   /api/admin/withdrawals?cursor=&limit=&status=
POST  /api/admin/withdrawals/:id/send
POST  /api/admin/withdrawals/:id/mark-paid       (manual provider only)
POST  /api/admin/withdrawals/:id/reject          { reason }
POST  /api/admin/withdrawals/:id/reconcile       (razorpayx, processing only)
GET   /api/admin/payout-settings
PATCH /api/admin/payout-settings                 { provider }
GET   /api/admin/payout-policy
PATCH /api/admin/payout-policy                   { minimumCredits, creditToMinor, feeMinor }
```

Webhook, new `backend/src/routes/webhooks.route.js` route (or alongside wherever
`/api/wallet/topup/webhook` currently lives — implementation plan checks), unauthenticated by
design (caller is RazorpayX), raw-body captured the same way `app.js` already does for the
topup webhook:

```
POST /api/webhooks/razorpayx/payouts
```

Every new route gets a `@swagger` JSDoc block per repo convention.

## Edge cases (mapped to the mechanism above)

- **Insufficient balance** → `applyTransaction`'s existing conditional update throws 422, which
  `createRequest` lets propagate — no hold is ever partially created (the request row is created
  in the same transaction as the debit, so a debit failure means no row either).
- **Unverified payout method** → 409 raised in `createRequest` before any wallet touch.
- **Concurrent double-request** → the same atomic conditional-decrement `applyTransaction`
  already uses for every other debit; two racing requests against a balance that covers one both
  attempt the debit, only one succeeds.
- **Rejection/cancellation returns the hold** → `withdrawal_refund`, applied inside the same
  transaction as the status flip, idempotent via the conditional status transition guarding it.
- **Webhook never arrives** → admin-triggered `/reconcile`, polls `fetchPayout`.
- **RazorpayX rejects/reverses post-acceptance** → `applyTerminalOutcome` handles `reversed`
  exactly like `failed` (refund + terminal), `rejectionReason` populated from the webhook's
  `status_details`.
- **RazorpayX account itself out of funds** → surfaces as the payout landing in `failed` (loud
  `appLogger.error`, same pattern as `refundOrder`'s reconciliation-needed log) with the hold
  returned — never a silently stuck `processing` row forever, because `queue_if_low_balance:
  false` is what we pass (fail fast and visibly rather than queue invisibly).
- **Integer credits** — `createRequest` validates `Number.isInteger(credits)` at the API
  boundary before ever reaching `applyTransaction`.
- **INR only** — `currency` is always `"INR"`, no multi-currency branching anywhere.

## Admin console (`admin-console/`)

- `app/payouts/page.tsx`, structurally mirroring `app/payments/page.tsx`: a `Segmented`
  manual/razorpayx provider toggle (confirm dialog on switching **into** razorpayx — that's the
  one that moves real money, the inverse of topup's test→live framing), a policy editor (three
  number inputs + save), a status-filtered cursor table (`pending, processing, paid, rejected,
  failed, cancelled`), a **Send** button on `pending` rows (confirm dialog — decision #1's
  callout that this needs one since it moves money out), a **Reject** button on `pending` rows
  reusing `creators/page.tsx`'s required-reason `Textarea`+`Dialog`, a **Reconcile** button on
  `processing` rows, a **Mark paid** button on `processing` rows when `provider === "manual"`.
- `lib/types.ts`: `WithdrawalStatus`, `WithdrawalRequest`, `PayoutSettings`, `PayoutPolicy` types.
- `lib/api.ts`: matching client methods (check current file for the exact wrapper shape before
  adding).
- `components/AppShell.tsx`: new `NAV` entry (`{ href: "/payouts", label: "Payouts", icon:
  Banknote }` or similar — implementation plan picks the closest existing lucide icon).
- `lib/auditLog.ts`: `ACTION_LABELS` entries for the five new audit actions.
- Visual direction: run through `frontend-design:frontend-design` before building the page so it
  reads as an intentional addition to the existing shadcn/ui console, not a copy-pasted clone of
  the payments page with find-and-replace.

## Flutter (`frontend/`)

- `lib/data/models/withdrawal_model.dart`: `WithdrawalStatus` enum updated to the six values
  above (drop `approved`, add `processing`/`failed`); `withdrawalStatusFrom` switch updated to
  match.
- `lib/controllers/withdrawal_controller.dart`: `held` getter's status check becomes
  `status == WithdrawalStatus.pending || status == WithdrawalStatus.processing`.
- `lib/views/creator_console/withdraw_view.dart`: `_HistoryRow`'s status→(label, color) switch
  gets `processing` and `failed` cases; existing statuses' labels/colors unchanged.
- **New**: an "Add payout method" screen (none exists today) — bank account (account number +
  IFSC + holder name) or UPI (VPA) form, posting to `POST /api/provider/me/payout-methods`,
  reachable from `withdraw_view.dart`'s existing empty state ("Add a bank account or UPI id to
  withdraw") and from the method list. Designed via `frontend-design:frontend-design` to match
  the existing `AppColors.auroraGradient`/`GradientButton`/`AppTextStyles` visual language already
  established in `withdraw_view.dart` — not a generic form dropped in.
- Last step, only after everything above is wired and tested: flip
  `AppConfig.withdrawalsEnabled = true` in `lib/core/config/app_config.dart`.

## Environment (`.env.example`)

```
PAYOUT_PROVIDER=manual
RAZORPAYX_KEY_ID=<razorpayx-key-id>
RAZORPAYX_KEY_SECRET=<razorpayx-key-secret>
RAZORPAYX_ACCOUNT_NUMBER=<razorpayx-virtual-account-number>
RAZORPAYX_WEBHOOK_SECRET=<razorpayx-payouts-webhook-secret>
```
Each with a comment explaining what breaks without it, per repo convention.

## Testing (deferred to the "one pass at the end" the user asked for, planned now)

- `tests/razorpayxProvider.test.js` — mocks the RazorpayX SDK/HTTP client at the module
  boundary, exercises real HMAC signature verification with no network, mirrors
  `razorpayProvider.test.js`.
- `tests/payoutApi.test.js` — mocks the whole `razorpayx.js` provider file, tests
  routing/wiring/idempotency through supertest, mirrors `razorpayTopupApi.test.js`.
- `tests/payoutService.test.js` (or folded into the above) — the transactional hold/refund path
  using `tests/helpers/testDbReplSet.js`, mirroring how `topupService`'s refund path is tested.
- `tests/accessService`-style truth-table thinking does not apply here (payouts aren't gated by
  `accessService`), but the admin-route auth guard (non-admin gets 403) gets the same one-line
  coverage every other admin route has.

## Self-review

- **Placeholder scan**: none — every field, enum value, and endpoint above is a concrete name a
  later reader can grep for.
- **Internal consistency**: the six-value status enum is used identically in the DB model,
  backend service, admin console, and Flutter sections above; `provider` (`manual`/`razorpayx`)
  is pinned at both `PayoutMethod` and `WithdrawalRequest` creation time, never re-resolved.
- **Scope check**: single subsystem (creator payouts end-to-end), not decomposed further —
  matches the handoff's framing as one task.
- **Ambiguity check resolved inline**: the status enum mismatch between the Flutter draft and
  the handoff's suggested model is resolved above (six values, `approved` dropped). One item
  intentionally left as an implementation-plan decision rather than pre-decided here: whether
  admin payout routes live in a new file or inside the existing `admin.route.js` — that's a file
  size call the plan makes after looking at the file's current length, not an architectural one.
