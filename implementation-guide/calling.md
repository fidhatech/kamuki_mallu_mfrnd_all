# WebRTC Calling — Implementation Guide

> **Updated in Phase 5.** `call:initiate` now runs the same central access check as chat and
> content, so a call can be refused for reasons that did not exist in Phase 2 — the creator
> is not approved, has stopped accepting calls, has blocked you, or has gated this call type
> behind a subscription. The new `call:error` codes are in the table below, and what each one
> should render is in [creator-profiles.md](creator-profiles.md#access-verdicts--read-this-before-building-any-button).
> Nothing about the signaling, ringing, relay or billing flow changed.

Covers Phase 2 ("WebRTC Calling") of the backend: Socket.IO signaling, presence tracking, the call session lifecycle, the provider directory, and self-hosted TURN/STUN credential issuance. This builds directly on Phase 1 (`implementation-guide/auth-and-wallet.md`) — you need a valid JWT from `POST /api/auth/login` before any of this works. This is a live contract — cross-check `/api-docs` and the actual route/handler code if anything here looks stale.

See `implementation-guide/README.md` for base URL, running the server locally, CORS, and the general REST error-body shape.

## Connecting the socket

The signaling transport is Socket.IO, attached to the **same HTTP server and port** as the REST API (no separate WS port). Connect to the same origin as your REST calls, e.g. `http://localhost:3000` in local dev.

Auth is passed in the Socket.IO connection options, **not** as a header:

```js
import { io } from "socket.io-client";

const socket = io("http://localhost:3000", {
  auth: { token }, // the JWT string from POST /api/auth/login, no "Bearer " prefix
});
```

- The server reads `socket.handshake.auth.token`. A token passed any other way (query string, custom header, etc.) is not read and the connection will be rejected as if no token was sent.
- If the token is **missing**, **malformed/invalid**, or **expired**, the connection is rejected before `connection` fires — the client gets a `connect_error` event, not a normal connect followed by a later error. There is no partial/anonymous connection mode.
- A successful connection immediately marks the user "online" in the server's presence map (used by `GET /api/providers` and by `call:initiate`'s offline check) and marks them "offline" the instant the socket disconnects, for any reason (explicit `.close()`, tab close, network drop, navigation away). There is no grace period/reconnect window — going offline is immediate.
- One socket connection is expected per logged-in user session. Presence and the call registry are keyed by `userId`, not `socketId` — if you open two tabs as the same user, the second connection's `socket.id` silently overwrites the first as that user's "current" socket in the presence map, and signaling will only reach whichever tab connected most recently.
- This is a single-process, in-memory implementation (presence map and call registry both live in Node process memory, not Redis/DB). A server restart drops all live call/presence state, though it does not need special client-side handling in this phase — the client will get a normal socket `disconnect`, same as any other drop.

## Call lifecycle — happy path

All call-related events are on the default Socket.IO namespace (`/`) and are prefixed `call:`. Every payload below is the exact shape emitted/expected by the server — there is no wrapping envelope.

| # | Direction | Event | Payload | Notes |
|---|---|---|---|---|
| 1 | caller → server | `call:initiate` | `{ providerId: string, callType: "audio" \| "video" }` | `providerId` is the target's user id (a `service_provider` account). |
| 2 | server → caller | `call:initiated` | `{ callId: string }` | Ack to the caller only, confirming the `Call` record was created and the ring was sent. Not sent to the provider. |
| 3 | server → provider | `call:ring` | `{ callId: string, callerId: string, callerName: string, callType: "audio" \| "video" }` | Sent to the provider's socket only. `callerName` is the caller's `User.name` at ring time (or the literal string `"Unknown"` if the caller document couldn't be found — should not normally happen). |
| 4 | provider → server | `call:accept` | `{ callId: string }` | |
| 5 | server → **both** | `call:accepted` | `{ callId: string }` | Sent to caller and provider both — this is the signal for both sides to start WebRTC negotiation (create `RTCPeerConnection`, caller creates the offer). |
| 6 | caller → server | `call:offer` | `{ callId: string, payload: <your SDP offer object> }` | `payload` is opaque to the server — it relays verbatim, no validation of contents. |
| 7 | server → provider | `call:offer` | `{ callId: string, payload: <same object> }` | Relayed to the other participant under the **same event name** (`call:offer`), not a distinct `call:offer-received` event. |
| 8 | provider → server → caller | `call:answer` | `{ callId: string, payload: <your SDP answer object> }` | Same relay pattern, opposite direction. |
| 9 | either → server → other | `call:ice-candidate` | `{ callId: string, payload: <your ICE candidate object> }` | Same relay pattern; emit one per candidate, in either direction, as many times as needed. |
| 10 | either → server | `call:end` | `{ callId: string }` | Either participant can end the call at any point after it's `ongoing` (or even while still `ringing`, though `call:reject`/timeout are the normal paths for that). |
| 11 | server → the other participant | `call:ended` | `{ callId: string }` | Sent only to whichever side didn't send `call:end`. The side that sent `call:end` does not get `call:ended` back — treat your own end action as already-handled locally. |

Implementation detail worth knowing: `call:offer`, `call:answer`, and `call:ice-candidate` are all handled by the exact same server-side relay logic — the server does not distinguish between them beyond retransmitting under the same event name to "whichever participant didn't send this." There's no offer/answer ordering enforcement server-side; the server relays whatever you send whenever you send it. Your client-side WebRTC/SDP state machine is responsible for ordering correctness.

### Sequence, visually

```
caller                          server                          provider
  |--- call:initiate ------------>|                                  |
  |<-- call:initiated ------------|                                  |
  |                                |--- call:ring ------------------->|
  |                                |<-- call:accept ------------------|
  |<-- call:accepted --------------|--- call:accepted --------------->|
  |--- call:offer ---------------->|--- call:offer ------------------>|
  |                                |<-- call:answer -------------------|
  |<-- call:answer ----------------|                                  |
  |--- call:ice-candidate -------->|--- call:ice-candidate ---------->|
  |                                |<-- call:ice-candidate ------------|
  |<-- call:ice-candidate ---------|                                  |
  |--- call:end ------------------>|--- call:ended ------------------>|
```

(ICE candidates flow in both directions, interleaved with/after offer/answer, however your WebRTC stack produces them — the diagram above just shows one of each for brevity.)

### `Call` record fields (for context, not directly exposed via any GET endpoint yet)

| Field | Type | Notes |
|---|---|---|
| `callerId` | ObjectId (User) | |
| `providerId` | ObjectId (User) | |
| `callType` | `"audio"` \| `"video"` | |
| `status` | `"ringing"` \| `"accepted"`\* \| `"rejected"` \| `"missed"` \| `"cancelled"` \| `"ongoing"` \| `"ended"` | \*`"accepted"` is a defined enum value but the current code transitions straight from `"ringing"` to `"ongoing"` on accept — you will not see `"accepted"` as a persisted status in practice. |
| `ratePerMinuteSnapshot` | Number (credits, ≥ 0) | See "Rate snapshot" section below. |
| `startedAt` | Date, optional | Set when status becomes `"ongoing"` (i.e. on `call:accept`). |
| `endedAt` | Date, optional | Set when status becomes `"ended"`. |
| `createdAt` | Date | Set at `call:initiate`. |

There is currently **no REST endpoint to read `Call` records** (no call history/list endpoint) — see "What's NOT built yet."

## Errors — `call:error`

Any rejected socket action emits `call:error` **back to the emitting socket only** (never broadcast to the other participant, never silently dropped):

```json
{ "code": "string", "message": "human-readable string" }
```

`code` is one of a fixed set. Exact triggering condition for each, from the actual handler logic in `call:initiate` (checked in this order — first failing check wins) and the relay/accept/reject handlers:

| Code | Fires when | Which handler |
|---|---|---|
| `invalid_payload` | `call:initiate` payload is missing `providerId`, or `callType` is not exactly `"audio"` or `"video"` — **or** `providerId === ` your own user id (self-calling). | `call:initiate` |
| `not_found` | `providerId` doesn't resolve to any `User`, **or** it resolves to a `User` whose `role` is not `"service_provider"` (e.g. targeting a regular `user` or an `admin`). Also fires from `call:offer`/`call:answer`/`call:ice-candidate`/`call:end` if `callId` isn't a live entry in the in-memory call registry (unknown id, or the call already ended/was removed). | `call:initiate`; relay handlers; `call:end` |
| `provider_offline` | The target resolves to a real `service_provider`, but that user has no live socket connection per the presence map at the moment of `call:initiate`. Checked *after* `not_found`, *before* `busy`. | `call:initiate` |
| `busy` | Either the caller **or** the target provider is already registered as a participant (caller or provider role) of any other live call in the in-memory registry — checked *after* `provider_offline`. Symmetric: it doesn't matter which of the two is the one already occupied. | `call:initiate` |
| `creator_unavailable` | **Phase 5.** The creator's `verification.state` is not `approved`, **or** their `availability.acceptingCalls` switch is off. Deliberately one code for both: a user must not be able to tell an unapproved creator from an unavailable one. Nothing the user can do fixes it — disable the button, don't offer a remedy. | `call:initiate` |
| `blocked` | **Phase 5.** Either party has blocked the other, in either direction. The API never says which way round. Blocked creators are already filtered out of discovery, so this only fires from a stale screen — treat it as "this creator is gone" and navigate back. | `call:initiate` |
| `subscription_required` | **Phase 5.** The creator set `access.audio` or `access.video` to `subscribers_only` and the caller has no active subscription. Show the subscribe CTA, not a top-up. | `call:initiate` |
| `insufficient_balance` | Caller's current `Wallet.balance` is less than the creator's **current** rate for the requested `callType` (`pricing.videoPerMinute` for video, `pricing.audioPerMinute` for audio, read fresh at this moment, not cached) — i.e. they can't afford one full minute at today's rate. A rate of `0` always passes regardless of balance, including balance `0`. Checked **last**. | `call:initiate` |
| `forbidden` | `call:accept`/`call:reject`: the emitting socket's user id is not the `providerId` registered for that `callId`. Relay handlers (`call:offer`/`answer`/`ice-candidate`/`call:end`): the emitting socket's user id is neither the `callerId` nor `providerId` of that call — i.e. the call exists but you're not a participant of it (e.g. a third party guessing/reusing a `callId`). | `call:accept`, `call:reject`, relay handlers, `call:end` |

Notes:
- Validation order matters for `call:initiate` specifically: payload shape/self-call → provider exists & is a `service_provider` → provider online → nobody busy → **then the Phase 5 access check**, itself ordered: approved → not blocked → accepting calls → subscription → balance. Only the first failing check's error is emitted; later checks are never reached.
- **That ordering is a product rule, not an implementation detail.** A blocked caller with an empty wallet is told `blocked`, never `insufficient_balance` — do not sell credits to someone who cannot use them. Render your call button as a switch on `code`, not as a chain of your own checks.
- The last four codes above are exactly the `reason` values `GET /api/creators/{id}` returns in its `access.audio` / `access.video` verdicts, **before** the user ever taps. Use those to render the button's state up front; treat the socket error as the race-condition backstop for when something changed between the profile load and the tap.
- No `Call` document is created for `not_found`, `provider_offline`, `busy`, or any access-check failure — a `Call` record is only ever created after all pre-checks pass.
- `call:accept`/`call:reject` from someone who isn't the registered provider (including the caller trying to accept their own call, or an unrelated third party) get `forbidden`, not `not_found`, even if the `callId` doesn't exist (the "entry missing" and "wrong user" cases share the same `forbidden` response for accept/reject).

## Reject path

- **`call:reject`** (provider → server) `{ callId }`. Only the registered provider can call this (otherwise `forbidden`).
- Server clears the ring timer, sets `Call.status = "rejected"`, emits **`call:rejected`** `{ callId }` to the **caller only**, and removes the call from the live registry.
- The provider does not get any confirmation event back for their own `call:reject` — same "the actor doesn't get echoed their own action" pattern as `call:end`/`call:ended`.

## Ring timeout ("missed") — fully server-driven

- If the provider neither accepts nor rejects within **30 seconds** of `call:ring` being sent, the server automatically:
  1. Sets `Call.status = "missed"`.
  2. Emits **`call:missed`** `{ callId }` to the **caller** — never to the provider.
  3. Removes the call from the live registry.
- **The frontend does not need to implement its own 30-second countdown or client-side timeout logic at all.** Just listen for `call:missed` on the caller's socket and treat it as "nobody picked up" (stop your ringing UI, etc.). The provider side simply stops ringing implicitly once the call is gone from the registry — no timeout-specific event is sent to the provider.
- The 30s window is a server-side constant (`RING_TIMEOUT_MS`, default 30000ms) — not configurable per-call and not something the client controls or should try to reproduce.
- **`call:missed` always means "the caller specifically" is being told the call went unanswered** — whether from an actual timeout or from the provider disconnecting while the call was still ringing (see next section). Don't build separate handling for "timed out" vs "provider vanished" — from the frontend's perspective they're the same event with the same meaning.

## Going offline after unanswered calls (creator app)

A creator with any switch on is listed as **online** even when their app is backgrounded, swiped
away or killed — as long as a push can ring their phone (a registered FCM device, or a PushKit
token on iOS). Discovery's `online` flag and list both use that rule.

The counterweight: every ring the creator does not take — it **times out** (`missed`), they
**decline** it (`call:reject` or `POST /api/calls/:id/reject`), or their own phone **drops the
socket** mid-ring with no device to fall back on — adds one to `availability.missedCallStreak`.
At **3 in a row** the server switches audio, video and chat all off, takes them out of discovery,
and tells the creator:

- over the socket, if connected — `availability:changed`:
  `{ reason: "missed_calls", missedCalls: 3, availability: { acceptingCalls, acceptingAudioCalls, acceptingVideoCalls, acceptingChats }, autoOfflineAt }`
- by push, type `availability_off` (with `title` / `body`; also lands in the notification list).

Answering a call resets the count, and so does any `PATCH /api/provider/me/availability`, which
also clears `availability.autoOfflineAt`. Both fields appear only on the creator's own profile
(`GET /api/provider/me`). A caller hanging up while it rings (`cancelled`) does not count.

## Disconnect / cleanup behavior

Socket.IO's `disconnect` event on either side is handled server-side as if that user had taken the equivalent explicit action, so **the frontend needs no special-case logic for "the other side dropped" vs. "the other side clicked a button"** — the same events fire either way:

| Who disconnects | Call state at disconnect | Event fired | To whom | Resulting `Call.status` |
|---|---|---|---|---|
| Caller | `ringing` (not yet accepted) | `call:cancelled` | Provider | `cancelled` |
| Provider | `ringing` (not yet accepted) | `call:missed` | Caller | `missed` |
| Either participant | `ongoing` (already accepted) | `call:ended` | The other participant | `ended` |

In every case the call is fully removed from the live registry and any pending ring timer is cleared — there is never an orphaned/stuck call left behind by a disconnect. Practically:

- Listen for `call:cancelled` the same way you'd listen for an explicit reject-equivalent on the provider side while ringing (the caller backed out before you answered).
- Listen for `call:missed` on the caller's socket for *both* the 30s timeout case and the "provider's connection dropped while ringing" case — they are indistinguishable and should be handled identically.
- Listen for `call:ended` on whichever side didn't disconnect for *both* an explicit `call:end` from the peer and an involuntary drop (closed tab, lost network, app backgrounded and socket died, etc.) — again, indistinguishable and should be handled identically. Tear down your `RTCPeerConnection`/media the same way regardless of which caused it.

## Rate snapshot (`ratePerMinuteSnapshot`)

- Captured **once**, at the moment `call:initiate` succeeds, from the provider's `ServiceProviderProfile` at that instant — specifically the **rate matching the call's `callType`**: a `video` call snapshots `ratePerMinuteVideo`, an `audio` call snapshots `ratePerMinuteAudio`. The other call type's rate is irrelevant to this call.
- It is stored on the `Call` document as a single `ratePerMinuteSnapshot` number and **never updated again for that call**, even if an admin changes the creator's price while the call is still `ringing` or `ongoing`.
- This is what a future "cost so far" UI (Phase 3 billing, not yet built) would multiply by elapsed minutes — but nothing today actually debits/credits the wallet during or after a call. See "What's NOT built yet."
- The `insufficient_balance` check at initiate time compares the caller's wallet balance against that same call-type-specific rate **as read at that same moment** — i.e. the check and the snapshot are the same read, not two separate reads that could disagree.

## `callType`: audio vs video

`callType` is one of exactly `"audio"` or `"video"` — any other value is rejected with `invalid_payload` at `call:initiate`. The server treats both identically for every signaling purpose: presence checks, busy checks, balance checks, the ring/accept/reject/relay/end flow, and the `Call` record itself (`callType` is just stored, never branched on server-side). The distinction only matters client-side, for what you negotiate in the WebRTC SDP (e.g. whether you call `getUserMedia({ audio: true, video: true })` vs `{ audio: true }`, and whether your `RTCPeerConnection` gets a video transceiver). The value round-trips: it's included in the `call:ring` payload the provider receives, so the provider's UI can show "incoming video call" vs "incoming audio call" and request the matching media type before answering.

## `GET /api/providers`

> **Superseded in Phase 5 by `GET /api/creators`**, which carries photos, bios, all four
> prices, per-feature access rules, filters and cursor pagination — see
> [creator-profiles.md](creator-profiles.md). `/api/providers` still works and is still the
> simplest way to get a name, a rate and an online flag, but it now **only returns approved
> creators**, since an unapproved one cannot be called.

Auth: required (`requireAuth`), any role.

No request parameters, no pagination.

Success — `200 OK`:

```json
{
  "providers": [
    { "id": "665f1a2b3c4d5e6f7a8b9c0d", "name": "Jane Provider", "ratePerMinuteAudio": 15, "ratePerMinuteVideo": 25, "online": true },
    { "id": "665f1a2b3c4d5e6f7a8b9c0e", "name": "John Provider", "ratePerMinuteAudio": 0, "ratePerMinuteVideo": 0, "online": false }
  ]
}
```

| Field | Type | Notes |
|---|---|---|
| `id` | string | The provider's user id — this is the `providerId` you pass to `call:initiate`. |
| `name` | string | `User.name`. |
| `ratePerMinuteAudio` | number | Current **audio** rate from `ServiceProviderProfile`; `0` if the provider has never set one (never `null`/`undefined`). |
| `ratePerMinuteVideo` | number | Current **video** rate from `ServiceProviderProfile`; `0` if the provider has never set one (never `null`/`undefined`). |
| `online` | boolean | **Computed live from the server's in-memory presence map at the exact moment the request is handled — not cached, not pushed.** |

Pick the rate that matches the `callType` you intend to place: an `audio` call bills at `ratePerMinuteAudio`, a `video` call at `ratePerMinuteVideo`. That per-call-type rate is what gets locked into the call's `ratePerMinuteSnapshot` at initiate (see "Rate snapshot" below).

Returns an entry for every account with `role: "service_provider"`, regardless of whether they've ever set a rate or ever connected a socket.

**Important for the frontend:** there is no WebSocket/push event for presence changes (a provider coming online/offline). If your UI shows a provider list and needs to reflect current online status, you must poll `GET /api/providers` (or refetch on a relevant user action, e.g. right before showing a "call" button) — a provider who was `online: true` five seconds ago may be offline now with no notification. Don't cache this response for longer than you're willing to have `online` go stale.

Errors: `401` if the token is missing/invalid/expired (same shape as every other Phase 1 protected route: `{ error: { message } }`).

## `GET /api/turn-credentials`

Auth: required (`requireAuth`), any role.

No request parameters.

Success — `200 OK`:

```json
{
  "iceServers": [
    { "urls": "stun:localhost:3478" },
    { "urls": "turn:localhost:3478", "username": "1735999999:665f1a2b3c4d5e6f7a8b9c0d", "credential": "base64-hmac-string==" }
  ],
  "ttl": 3600
}
```

### How to use it

Pass `iceServers` straight into your `RTCPeerConnection` constructor, unmodified:

```js
const res = await fetch("/api/turn-credentials", { headers: { Authorization: `Bearer ${token}` } });
const { iceServers, ttl } = await res.json();
const pc = new RTCPeerConnection({ iceServers });
```

- `iceServers[0]` is a bare STUN server (no credentials needed for STUN).
- `iceServers[1]` is the TURN server: `username` embeds an expiry Unix timestamp (`"<expiry>:<userId>"`) and `credential` is an HMAC-SHA1 of that username under the server's shared secret, base64-encoded — this is the standard coturn REST-API credential format. You don't need to construct or interpret this yourself, just pass it through.
- **`ttl` is in seconds; `3600` = 1 hour.** The credential embedded in `username`/`credential` stops being accepted by the TURN server once that window elapses (the expiry is baked into `username`, which coturn checks). Fetch fresh credentials for each new call rather than reusing one set across a long-lived session — at minimum, refetch if more than `ttl` seconds have passed since your last fetch and you're about to start a new call. A credential fetched for one call is fine to reuse for the duration of that same call even if it happens to run long, since coturn only checks the timestamp at allocation time, but don't stockpile them for future calls.
- Each call to this endpoint mints an independent, freshly-expiring pair — there's no server-side cache or single shared token; hitting it twice in a row gives you two valid (but different) credentials.
- **`500 Internal Server Error`** if the backend's `TURN_SECRET` environment variable isn't configured. This is an operator/deployment issue (the backend was never given its shared secret), not a caller error — there is no request-side fix; retrying with different input won't help. Surface this to the user as "calling is temporarily unavailable" rather than treating it like a validation error.
- `401` if the token is missing/invalid/expired.

**Environment reality check:** the coturn TURN/STUN server itself is not actually running in this environment (see below) — this endpoint will hand back well-formed credentials pointing at a `TURN_HOST` that may not have a live coturn instance behind it yet. WebRTC connections between peers on the same LAN or with straightforward NAT will still work via STUN/host candidates alone; only NAT-traversal-hard scenarios actually need the TURN relay to be live.

## What's NOT built yet

Do not build frontend flows that assume these exist — none of them are implemented in Phase 2:

- ~~Per-minute wallet billing during calls~~ — **built in Phase 3.** See [billing.md](billing.md): the server debits and credits once per completed minute and pushes `call:billing-tick`. Don't estimate cost client-side; render the server's `minutesBilled` and `callerBalance`.
- **Call history / call list endpoint** — no `GET` endpoint returns past or in-progress `Call` records for a user. The only way a client learns about a call's existence is by being a live participant in its socket events at the time they happen. Don't build a "recent calls" screen against this API yet.
- **Push notifications of any kind** — Roadmap Phase 6, still unbuilt, and the biggest remaining gap: a backgrounded socket is a dead socket, so **an incoming call does not ring a phone that isn't in the foreground**. Nothing the app can do works around this. It also affects chat — see [chat.md](chat.md).
- **Presence change events** — no event tells the frontend when a creator goes online or offline; the `online` field on `GET /api/creators` and `GET /api/providers` is a point-in-time snapshot. Refetch on screen focus.
- **A live, running TURN server** — `infra/coturn/docker-compose.yml` and `infra/coturn/turnserver.conf` define a self-hosted coturn setup, but it requires Docker and an actual deployment step that hasn't happened in this environment. `GET /api/turn-credentials` will issue valid-looking credentials regardless of whether a coturn instance is actually listening at `TURN_HOST`.
- **Horizontal scaling of the signaling server** — presence and the call registry are single-process, in-memory `Map`s (no Redis/multi-instance adapter). Fine for one Node process; would need rework before running multiple backend instances behind a load balancer.
- **Call recording, transcription, or any server-side media handling** — this backend only relays signaling (SDP/ICE), never touches actual audio/video media streams, which flow directly peer-to-peer or via the TURN relay, never through the Node process.
- Everything already listed as not-built in Phase 1 (`implementation-guide/auth-and-wallet.md`) still applies — no refresh tokens, no wallet read/history endpoint, no real payment top-up, etc.
