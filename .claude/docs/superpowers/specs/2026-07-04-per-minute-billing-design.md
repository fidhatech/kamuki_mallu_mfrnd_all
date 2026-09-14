# Phase 3: Per-Minute Call Billing

Date: 2026-07-04
Status: Approved

## Context

Phase 1 (accounts, RBAC, wallet ledger) and Phase 2 (WebRTC signaling, call lifecycle) are built and tested. This phase closes the loop: while a call is `ongoing`, the caller's wallet is debited and the provider's is credited once per completed minute at the provider's rate, using the `ratePerMinuteSnapshot` already captured at call initiation. A call whose caller runs out of balance is force-ended rather than allowed to continue unpaid.

## Goals

- Live per-minute billing during an `ongoing` call: one atomic debit+credit pair per completed 60s interval.
- Force-end a call the instant its caller can no longer afford the next minute, notifying both sides with a reason.
- Atomic debit/credit — no scenario where a caller is charged but the provider isn't paid, or vice versa.
- Durable across a server restart: no call left permanently stuck in `ringing`/`ongoing` in the database with no way to resolve it.
- Live billing visibility: both participants receive a socket push each time a minute is billed.
- Free calls (`ratePerMinuteSnapshot === 0`) never trigger any billing machinery.

## Non-goals (explicitly deferred)

- Withdrawals or converting provider earnings to real currency — still out of scope (per Phase 1).
- Any UI/analytics for call cost history beyond what `Call.minutesBilled` and the existing `WalletTransaction` ledger already provide.
- Resuming a call's live media/signaling after a server restart — restart recovery here is limited to correcting stuck database state, not resurrecting a dead call (the sockets are already gone by the time the server comes back up).
- Horizontal scaling of billing timers (still one Node process, per Phase 2's existing non-goal).

## Data model changes

**`Call`** (`backend/src/models/Call.js`) — two new fields:

| Field | Type | Notes |
|---|---|---|
| `minutesBilled` | Number, default 0 | Incremented on every successful billing tick. Denormalized running count — avoids re-summing `WalletTransaction`s for display. |
| `endReason` | String enum, optional | `"ended_by_participant"` \| `"insufficient_balance"` \| `"server_restart"`. Only set on terminal transitions caused by these three paths; a normal `rejected`/`busy` outcome doesn't need it since `status` already says why. |

No changes to `WalletTransaction` — each billing tick's debit/credit reuses the existing `reference` field, set to the `callId`, so every minute charged is traceable back to its call.

## Billing mechanism

When `call:accept` transitions a call to `ongoing` (existing Task 7 handler from Phase 2), and `ratePerMinuteSnapshot > 0`, start a `setInterval` at `BILLING_TICK_MS` (default 60,000; overridable via env var the same way `RING_TIMEOUT_MS` already is, purely for fast tests). The handle is stored on the `callRegistry` entry (new `billingIntervalHandle` field, parallel to `timeoutHandle`) so it can be cleared from every exit path: `call:end`, disconnect cleanup, and the tick's own force-end path.

Each tick, inside a single Mongo session/transaction:
1. Debit the caller: `applyTransaction(callerId, "call_debit", -rate, callId, session)`.
2. Credit the provider: `applyTransaction(providerId, "call_credit", rate, callId, session)`.

If the debit throws `AppError` with status 422 (insufficient balance — Phase 1's existing guard, unchanged), the transaction aborts (nothing is written), the interval is cleared, the `Call` is updated to `status: "ended", endReason: "insufficient_balance", endedAt: now`, and `call:ended { callId, reason: "insufficient_balance" }` is emitted to both participants.

Any other error (a transient Mongo fault, not a balance problem) also aborts the transaction — nothing partial is ever written — but does *not* force-end the call: it's caught, logged via `appLogger.error`, and the tick is simply skipped. The call stays `ongoing` and the next interval tries again 60s later. This avoids killing a live call over a momentary infra blip while insufficient-balance is still always enforced the moment it's actually true.

On success: increment `Call.minutesBilled`, emit `call:billing-tick { callId, minutesBilled, callerBalance }` to both participants (`callerBalance` read from the just-updated caller `Wallet`).

**Trailing partial minute:** never billed. A call ending at 2:34 elapsed bills exactly 2 minutes — the interval is cleared on `call:end` before a 3rd tick could ever fire.

**Normal end (`call:end`, either side, or disconnect during `ongoing`):** `Call.endReason` set to `"ended_by_participant"` alongside the existing `status: "ended"` update from Phase 2 — no other change to that path.

## Atomicity: Mongo transactions

`walletService.applyTransaction` (Phase 1) gets a new optional 5th parameter: `applyTransaction(userId, type, amount, reference = null, session = null)`. When `session` is provided, every `Wallet`/`WalletTransaction` operation inside runs against it; when omitted (every existing Phase 1/2 call site), behavior is byte-for-byte identical to today. The billing tick is the only caller that passes a session, wrapping both calls in `mongoose.startSession()` + `session.withTransaction(...)` — either both the debit and the credit commit, or neither does. This eliminates the debit-succeeds-credit-fails drift scenario entirely; there is no longer a window where it can happen.

**Infrastructure requirement:** Mongo transactions require a replica set (even a single-node one) — a standalone `mongod` cannot run them. This matters for:
- **Tests:** a new `tests/helpers/testDbReplSet.js`, structurally identical to the existing `testDb.js` but backed by `MongoMemoryReplSet` instead of `MongoMemoryServer`. Only the new billing test file uses it; all 10 existing suites keep using the standalone helper unchanged (no reason to pay the slower replica-set startup cost where transactions aren't needed).
- **Real deployment:** the target `MONGO_URI` must point at a replica-set-enabled Mongo (Atlas is a replica set by default; a local/self-hosted Mongo needs `--replSet` initiated). This is an operational note for whoever deploys this, not something this plan can configure — flagged here so it isn't a surprise in production.

## Startup reconciliation (server-restart durability)

New `backend/src/services/callReconciliationService.js`, exporting `reconcileStaleCalls()`:
- Any `Call` with `status: "ringing"` → `status: "missed", endReason: "server_restart", endedAt: now`.
- Any `Call` with `status: "ongoing"` → `status: "ended", endReason: "server_restart", endedAt: now`.

Called once from `backend/src/index.js`'s `startServer()`, immediately after `await connectDB()` succeeds and before `httpServer.listen(...)`. This is safe and necessary because a process restart already dropped every socket connection — there is no live call left to resume, only stale database rows that would otherwise stay `ringing`/`ongoing` forever with no participant able to ever end them. No re-billing happens at reconciliation time: `minutesBilled` already reflects every minute that was actually ticked before the restart, and per the "no partial minute" rule, nothing more is owed.

## Error handling

No new HTTP endpoints in this phase. Socket-side, the only new failure surface is the tick's insufficient-balance force-end, which is not an error emitted to the initiating action (there is no client action to fail) — it's a `call:ended { reason: "insufficient_balance" }` push, consistent with how Phase 2 already pushes `call:missed`/`call:cancelled` without an originating client request.

## Testing

- `Call` model: two new field tests (default `minutesBilled: 0`, `endReason` enum validation) added to the existing `tests/callModel.test.js`.
- `callReconciliationService.reconcileStaleCalls`: unit test using the existing standalone `testDb.js` helper (no transactions needed for a plain `updateMany`) — seed a `ringing` and an `ongoing` `Call` directly via the model, run reconciliation, assert both end up in the correct terminal state with `endReason: "server_restart"`.
- Billing tick lifecycle: new `tests/callBilling.test.js` using the new `testDbReplSet.js` helper plus the same real Socket.IO server pattern as `callSocket.test.js`, with `BILLING_TICK_MS` shortened for tests (same technique as `RING_TIMEOUT_MS`). Covers: a tick correctly debits caller/credits provider and emits `call:billing-tick`; multiple ticks accumulate `minutesBilled`; a tick that finds insufficient balance force-ends the call with the right `endReason` and both sides receive `call:ended`; ending a call between ticks never bills the trailing partial minute; a free call (`ratePerMinuteSnapshot: 0`) never starts a billing interval at all.
- `walletService.applyTransaction`'s new `session` parameter: extend the existing `tests/walletService.test.js` with a case that runs two calls inside a real transaction (via the replset helper) and confirms an abort (simulated by making the second call fail) leaves neither wallet changed — proving the atomicity guarantee this phase depends on.
