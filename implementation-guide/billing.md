# Per-Minute Call Billing — Implementation Guide

Covers Phase 3 ("Per-Minute Call Billing") of the backend: the wallet debit/credit that runs while a call is `ongoing`, the live billing push both participants receive, and the force-end when a caller runs out of balance. This builds directly on Phase 2 (`implementation-guide/calling.md`) — everything here happens **inside an already-`ongoing` call** established via the `call:initiate` → `call:ring` → `call:accept` flow documented there. It also assumes the Phase 1 wallet model (`implementation-guide/auth-and-wallet.md`): balances are abstract integer "credits", not real currency. This is a live contract — cross-check the actual handler code if anything here looks stale.

There are **no new REST endpoints in this phase**. All new behavior is socket-driven (during a call) or server-startup-driven (restart cleanup). You do not need to change how you connect the socket or how you set up a call — read `calling.md` first; this guide only adds events and semantics on top of it.

## What's new at a glance

- One new server → client event: **`call:billing-tick`**, pushed to **both** participants once per completed minute of an `ongoing` call.
- **`call:ended`** now always carries a **`reason`** field (see the "call:ended now carries a reason" section — this supersedes `calling.md`'s `call:ended` payload).
- A new terminal path: the server **force-ends** a call with `reason: "insufficient_balance"` when the caller can no longer afford the next minute.
- Money actually moves now: the caller is debited and the provider is credited each minute (Phase 2 stored `ratePerMinuteSnapshot` but never charged anything).

## `call:billing-tick` — the live billing push

Once a call is `ongoing` and the provider's rate is greater than 0, the server bills one minute at a time. Each time a minute is successfully billed, it emits `call:billing-tick` to **both** the caller and the provider (identical payload to each):

| Direction | Event | Payload |
|---|---|---|
| server → **both** participants | `call:billing-tick` | `{ callId: string, minutesBilled: number, callerBalance: number }` |

| Field | Type | Meaning |
|---|---|---|
| `callId` | string | The call this tick belongs to (same id from `call:initiated`/`call:ring`/`call:accepted`). |
| `minutesBilled` | number (integer) | Total completed minutes billed on this call **so far**, including this tick. Monotonically increasing: `1`, `2`, `3`, … on successive ticks. |
| `callerBalance` | number (integer credits) | The **caller's** wallet balance *after* this minute's debit. This is the caller's balance in both copies of the event — the provider receives the caller's balance, not their own. |

### How to use it

- **Caller UI:** show a running "cost so far" and/or "balance remaining." Cost so far = `minutesBilled × ratePerMinuteSnapshot` (the rate you locked at call start — see below); balance remaining = `callerBalance` straight off the event. You do not need to compute the debit yourself — `callerBalance` is authoritative.
- **Provider UI:** you also receive every tick. `minutesBilled` lets you show elapsed billed minutes / earnings so far (your earnings this call = `minutesBilled × ratePerMinuteSnapshot`, since you're credited the same amount the caller is debited). `callerBalance` is the **caller's** remaining balance — surface it if useful (e.g. warn "caller is running low" as it approaches the rate), so the provider isn't surprised when the call force-ends.
- Treat each tick as the live source of truth for balance **during** a call. There is now a `GET /api/wallet` endpoint (see `auth-and-wallet.md`) for reading a balance at rest — but it is not pushed and does not update mid-tick, so during an active call `call:billing-tick` remains the authoritative real-time balance. Use `GET /api/wallet` for a home/wallet screen outside a call (or to refresh after one ends); use `call:billing-tick` for the live in-call number.

## Billing timing — completed minutes only

- The **first** `call:billing-tick` fires **one full minute (60s) after** the call becomes `ongoing` (i.e. 60s after `call:accepted`), **not** immediately on accept. Subsequent ticks fire every 60s after that (at ~2:00, ~3:00, …).
- **Only completed minutes are billed.** A call that ends at 2:34 elapsed bills exactly **2** minutes; the trailing 34 seconds is free. The billing timer is cleared the instant the call ends, before a 3rd tick could fire.
- Because of this, the frontend should **not** optimistically show a charge for the in-progress (not-yet-completed) minute. Show the last confirmed `minutesBilled`/`callerBalance`, or clearly label any live-elapsed estimate as "in progress, not yet charged." A call that hangs up before the 60s mark bills **nothing**.
- The 60s interval is a server-side constant (`BILLING_TICK_MS`, default 60000ms) — the client neither controls nor should reproduce it. Do not run your own client-side billing timer; just render what arrives on `call:billing-tick`.

## Free calls (rate 0) — no ticks ever

If the provider's rate (`ratePerMinuteSnapshot`) is **0** at call start, the server never starts a billing timer for that call: **no `call:billing-tick` events ever fire**, and nothing is debited or credited. The call behaves exactly like a normal Phase 2 call with no billing overlay.

The frontend must handle a perfectly normal `ongoing` call that simply **never emits `call:billing-tick`**. Don't block your call UI waiting for a first tick, and don't treat "no tick yet" as an error — for a free call it never comes, and for a paid call it takes a full minute to arrive.

## `call:ended` now carries a `reason`

In Phase 3, **`call:ended` always includes a `reason` field**. This supersedes `calling.md` for the `call:ended` payload shape — wherever that guide shows `call:ended` as `{ callId }`, the real payload is now:

```json
{ "callId": "665f1a2b3c4d5e6f7a8b9c0d", "reason": "ended_by_participant" }
```

| `reason` value | Means | When it happens |
|---|---|---|
| `"ended_by_participant"` | A participant ended the call. | Someone explicitly sent `call:end`, **or** a participant's socket disconnected (closed tab, lost network, etc.) while the call was `ongoing`. These two cases are indistinguishable and should be handled identically (same as `calling.md`'s existing disconnect guidance). |
| `"insufficient_balance"` | The server force-ended the call because the caller could not afford the next minute. | On a billing tick where the caller's balance is less than the rate — the server ends the call itself; neither participant requested it. |

These are the **only two `reason` values the frontend will ever receive on `call:ended`.** (There is a third internal value, `"server_restart"`, but it is written only to the database and never delivered over a socket — see "Server-restart behavior.")

**Show different copy for the two reasons.** For `"ended_by_participant"`, the normal "Call ended" is fine. For `"insufficient_balance"`, tell the user why — e.g. on the caller's side "Call ended — you ran out of balance," and on the provider's side "Call ended — the caller ran out of balance." Regardless of reason, tear down your `RTCPeerConnection`/media the same way.

### Emitted to both sides

The billing/end logic emits `call:ended` (with `reason`) to **both** participants — including, for an explicit `call:end`, the participant who sent it. So on an ongoing call you may now receive `call:ended` for a call you yourself just ended.

> Note: this differs from `calling.md`, which described `call:ended` as going only to the side that *didn't* end the call. For an `ongoing` call in Phase 3, both sides receive it. Make your `call:ended` handler idempotent (tearing down an already-torn-down call should be a no-op) so receiving it after you've already ended locally is harmless. (For the insufficient-balance force-end and involuntary disconnects, a genuinely disconnected socket simply won't receive its copy — but the surviving participant always does.)

### The distinction that matters most

`insufficient_balance` is delivered as a **`call:ended` event, not a `call:error`.** Do not listen for `call:error` to detect a caller running out of funds mid-call — that never happens. (`call:error` still exists for the request-time failures documented in `calling.md`, e.g. the `insufficient_balance` *error code* returned from `call:initiate` when the caller can't afford even the first minute — that's a separate, pre-call check and is emitted as `call:error` to the initiating socket, as before.)

## How money moves

Per completed minute, atomically:

- The **caller** is debited `ratePerMinuteSnapshot` credits (a `call_debit` wallet transaction).
- The **provider** is credited the **same** `ratePerMinuteSnapshot` credits (a `call_credit` wallet transaction).

Both happen together or neither does (server-side Mongo transaction) — there is no state where the caller is charged but the provider isn't paid, or vice versa. This is invisible to the frontend beyond the resulting `callerBalance` on each `call:billing-tick`; there is nothing the client needs to send, confirm, or re-fetch. Balances are the same abstract integer credits from Phase 1.

## `ratePerMinuteSnapshot` — locked at call start

As `calling.md` already states, the rate is captured **once** when `call:initiate` succeeds and is **never changed for that call**, even if the provider updates their rates via `PATCH /api/provider/rate` mid-call. The captured value is the provider's **rate for this call's `callType`** — a video call locks in `ratePerMinuteVideo`, an audio call locks in `ratePerMinuteAudio` — and that single snapshot is exactly what's debited from the caller (and credited to the provider) each completed minute. Consequences for the billing UI:

- Every minute of a given call is billed at the **same** rate — the one in effect when the call started.
- **Total charged = `minutesBilled × (the rate shown at call start)`.** You can rely on this arithmetic; a mid-call rate change does not retroactively (or prospectively) affect the ongoing call.
- If you want to display the per-minute rate during the call, use the value you already had at call start (e.g. from the `GET /api/providers` list entry you called from, or a rate you displayed before initiating). The billing-tick payload does **not** re-send the rate; derive it from `callerBalance` deltas if you must, but the call-start rate is the reliable source.

## Server-restart behavior (mostly an ops concern)

If the backend process restarts mid-call:

- The socket disconnects — the frontend already handles this per `calling.md` (treat a socket `disconnect` during a call as the call being over: tear down media, drop back to the idle/"call ended" state).
- Server-side, on restart the call is marked ended in the database with `endReason: "server_restart"`. **But because the socket is already gone, the frontend will not receive a `call:ended` event for it.** Do not wait for one.
- Practically: **socket disconnection during a call = the call is over.** That's the whole client contract here; `"server_restart"` is a database-only value you'll never see over the wire.

## What's NOT built yet

Do not build frontend flows that assume these exist — none are implemented as of Phase 3:

- **No call-scoped cost/earnings read.** Balance at rest is now readable via `GET /api/wallet` (see `auth-and-wallet.md`), which returns the current balance plus the 20 most recent ledger entries (including `call_debit`/`call_credit` rows, each referencing its `callId`). But there is no endpoint that aggregates a *single call's* total cost/earnings, and the wallet read is capped at the last 20 entries — so a full "call cost history" / "earnings history" screen still can't be built purely against this API. `callerBalance` on `call:billing-tick` remains the only live in-call balance.
- **No withdrawal / cash-out of provider earnings.** Providers accumulate credits but there is no endpoint to convert them to real money or withdraw them.
- **No call-history / call-list endpoint.** As in Phase 2, there's still no `GET` for past or in-progress `Call` records (`minutesBilled`, `endReason`, etc. live only on the server-side `Call` document). The only way a client learns about a call is by being a live socket participant while it happens.
- **No partial-minute / pro-rated billing.** Billing is whole completed minutes only; the trailing partial minute is always free. There are no per-second charges and no rounding config.
- **Replica-set Mongo is required for billing to work.** Per-minute billing runs inside a Mongo transaction, which requires the backend's `MONGO_URI` to point at a **replica-set-enabled** MongoDB (MongoDB Atlas is one by default; a standalone `mongod` is **not** and cannot run transactions). This is a backend/ops requirement, not a frontend concern — but it's worth knowing the failure mode: **if, in some environment, calls run but no `call:billing-tick` ever arrives and no balance ever changes on a paid call, the likely cause is a standalone (non-replica-set) Mongo**, not a frontend bug. (Free calls legitimately never tick — don't confuse the two.)
- Everything listed as not-built in Phase 1 (`auth-and-wallet.md`) and Phase 2 (`calling.md`) still applies — no refresh tokens, no `/me` endpoint, no real payment top-up, no presence push, no live TURN server, no horizontal scaling, etc.
