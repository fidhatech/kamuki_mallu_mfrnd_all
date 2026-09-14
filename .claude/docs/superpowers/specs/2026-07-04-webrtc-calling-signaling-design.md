# Phase 2: WebRTC Calling — Signaling, Presence, TURN/STUN

Date: 2026-07-04
Status: Approved

## Context

Phase 1 (Foundation — accounts, RBAC, wallet ledger, service-provider rate) is built, tested, and documented. This phase builds the real-time layer: users discover and call service providers over audio/video via WebRTC, with the server handling signaling (ring/accept/reject/relay) and call session bookkeeping. Phase 3 (per-minute billing) will read this phase's `Call` records to debit/credit wallets — that logic is explicitly out of scope here.

## Goals

- Socket.IO signaling server sharing the existing Express HTTP server/port.
- JWT-authenticated socket connections, reusing Phase 1's `verifyToken`.
- Call session lifecycle persisted to a `Call` collection: ring → accept/reject/missed/cancelled → ongoing → ended.
- WebRTC offer/answer/ICE relay between exactly the two participants of a call.
- A minimal provider directory (`GET /api/providers`) so the frontend has something to call.
- A self-hosted TURN/STUN server (coturn) plus a backend-issued ephemeral-credential endpoint, so calls work across NATs/firewalls without relying on a third-party service or exposing a static shared secret to clients.
- Robust edge-case handling: offline targets, busy participants, ring timeouts, dropped connections mid-call, double-booking.

## Non-goals (explicitly deferred)

- Wallet debit/credit during calls — Phase 3.
- Horizontal scaling of the signaling server (multi-instance presence via Redis adapter) — single Node process is the deployment target for now; call this out as the known upgrade path.
- Call recording, transcription, or any media processing — this server only relays signaling messages, never touches media streams (those flow peer-to-peer or through TURN relay, never through this Node process).
- Managed/third-party TURN providers (Twilio, Xirsys, etc.) — self-hosted coturn only, since it needs no external account or API key.

## Architecture

`backend/src/index.js` changes from `app.listen(...)` to an explicit `http.createServer(app)` shared by both Express and a Socket.IO server attached via `new Server(httpServer, ...)`. This is a required refactor, not a new concern — Socket.IO must bind to the same underlying HTTP server (or its own port; sharing is simpler and avoids a second port to manage).

Socket auth: clients connect with `io(url, { auth: { token } })`; a Socket.IO middleware (`io.use(...)`) calls the existing `verifyToken`, rejects the connection on failure, and sets `socket.data.user = { id, role }` on success — mirroring `requireAuth`'s shape so downstream handlers use the same `req.user`/`socket.data.user.id` pattern.

Presence: `src/realtime/presence.js` exports a `Map<userId, socketId>` with `markOnline`, `markOffline`, `isOnline`, `getSocketId` — populated on `connection`/`disconnect`. In-process only (see Non-goals).

Call state: `src/realtime/callRegistry.js` tracks *live* call state in memory (`Map<callId, { callerId, providerId, ringTimeout }>`) for fast lookup during signaling relay and timeout management; the `Call` Mongoose document is the durable record, updated at each lifecycle transition. Losing in-memory state on a server restart mid-call is an acceptable known limitation for this phase (single-process, dev-stage deployment) — not something this spec engineers around.

## Data model

**Call** (`backend/src/models/Call.js`)

| Field | Type | Notes |
|---|---|---|
| `callerId` | ObjectId ref `User` | indexed |
| `providerId` | ObjectId ref `User` | indexed |
| `callType` | String enum (`audio`, `video`) | |
| `status` | String enum (`ringing`, `accepted`, `rejected`, `missed`, `cancelled`, `ongoing`, `ended`) | |
| `ratePerMinuteSnapshot` | Number (int, credits) | copied from `ServiceProviderProfile` at `call:initiate` time, so a later rate change never retroactively affects an in-progress or historical call |
| `startedAt` | Date, optional | set when status becomes `ongoing` |
| `endedAt` | Date, optional | set when status becomes `ended` |
| `createdAt` | Date | default now |

Indexes: `{ callerId: 1, createdAt: -1 }`, `{ providerId: 1, createdAt: -1 }`.

## REST additions

- `GET /api/providers` — `requireAuth` only (any role). Returns `[{ id, name, ratePerMinute, online }]` for every `service_provider` account, `online` computed from the presence map at request time. No pagination (YAGNI at current scale).
- `GET /api/turn-credentials` — `requireAuth` only. Returns ephemeral TURN/STUN config (see below).

## TURN/STUN setup

**Infrastructure:** `infra/coturn/docker-compose.yml` runs [coturn](https://github.com/coturn/coturn) in Docker, configured via `infra/coturn/turnserver.conf`:
- Listens on UDP/TCP 3478 (STUN/TURN) and a media relay port range (49160–49200, kept small for local dev — production would widen this and open it in the firewall).
- `use-auth-secret` + `static-auth-secret=${TURN_SECRET}` (env var, matches the backend's `TURN_SECRET`) — this is coturn's REST API auth mechanism: it validates any username/credential pair whose credential is `base64(HMAC-SHA1(secret, username))`, without coturn needing a database or the app needing to pre-register credentials with it.
- `realm=fidha.local` (dev placeholder).

**Backend credential issuance:** `src/services/turnService.js` exports `generateTurnCredentials(userId)`:
- `username = "${Math.floor(Date.now() / 1000) + TTL_SECONDS}:${userId}"` (unix timestamp TTL embedded, coturn's expected format)
- `credential = base64(hmacSha1(TURN_SECRET, username))`
- Returns `{ iceServers: [{ urls: "stun:<host>:3478" }, { urls: "turn:<host>:3478", username, credential }], ttl: TTL_SECONDS }`
- TTL is 1 hour. Credentials are per-request and never stored — this is what makes them "ephemeral": each `GET /api/turn-credentials` call mints a fresh, independently-expiring pair rather than handing out one long-lived shared secret. `TURN_SECRET` itself never leaves the backend.

This requires two new env vars: `TURN_SECRET` (shared with coturn's config) and `TURN_HOST` (public hostname/IP the frontend's ICE candidates should target — `localhost` for local dev). Per the existing convention, I cannot edit `.env`/`.env.example` myself — these need to be added manually before this phase's manual verification.

## Socket protocol

Namespace: default (`/`). All call-lifecycle events under a `call:` prefix.

- **`call:initiate`** (caller → server) `{ providerId, callType }`. Validates in order: `providerId` refers to an existing `service_provider` (else `call:error { code: "not_found" }`); provider is online per presence map (else `"provider_offline"`); neither caller nor provider is already registered in `callRegistry` as caller/provider of a live call (else `"busy"`); caller's `Wallet.balance >= ratePerMinuteSnapshot` (else `"insufficient_balance"`; a rate of 0 always passes). On success: creates `Call` (`status: "ringing"`), registers both participants in `callRegistry`, emits `call:ring { callId, callerId, callerName, callType }` to the provider's socket only, starts a 30s `setTimeout` stored on the registry entry.
- **`call:accept`** (provider → server) `{ callId }`. Must be the registered provider for that `callId` (else `"forbidden"`). Clears the ring timeout, sets `status: "ongoing"`, `startedAt: now`, emits `call:accepted { callId }` to both participants — this is the caller's and provider's signal to begin `RTCPeerConnection` negotiation.
- **`call:reject`** (provider → server) `{ callId }`. Clears timeout, sets `status: "rejected"`, emits `call:rejected { callId }` to the caller, removes both from `callRegistry`.
- **Ring timeout** (server-internal, no client event). Fires if neither accept nor reject arrives in 30s: sets `status: "missed"`, emits `call:missed { callId }` to the caller, removes both from `callRegistry`.
- **`call:offer` / `call:answer` / `call:ice-candidate`** (either participant → server) `{ callId, payload }`. Server looks up `callId` in `callRegistry`, confirms the sender is one of its two participants (else `"forbidden"`), relays `payload` verbatim to the *other* participant's socket under the same event name. No inspection of SDP/ICE contents — pure relay.
- **`call:end`** (either participant → server) `{ callId }`. Confirms sender is a participant. Sets `status: "ended"`, `endedAt: now`, emits `call:ended { callId }` to the other participant, removes both from `callRegistry`.
- **Disconnect handling**: on socket `disconnect`, if that user is a participant of any live entry in `callRegistry` (as caller or provider, in any state — `ringing` or `ongoing`), treat it as that user sending `call:end` (or, if still `ringing`, `call:cancelled`/`call:missed` as appropriate) — this guarantees a dropped connection can never leave a call stuck open with no way for the other side to know.

## Error handling

Socket-side failures emit `call:error { code, message }` back to the emitting socket only (never broadcast) rather than throwing, since sockets have no HTTP status codes. Fixed `code` values: `not_found`, `provider_offline`, `busy`, `insufficient_balance`, `forbidden`, `invalid_payload`. REST additions (`GET /api/providers`, `GET /api/turn-credentials`) reuse the existing `AppError`/global-error-handler pattern from Phase 1.

## Edge cases covered

- Caller targets a non-existent or non-provider `providerId` → `not_found`.
- Caller targets an offline provider → `provider_offline`, no `Call` document created (nothing to show in history for an attempt that never rang).
- Either party already in a live call (as caller or provider) → `busy`.
- Caller's wallet can't cover one minute at the provider's current rate → `insufficient_balance`, checked against the *current* `ServiceProviderProfile.ratePerMinute` at initiate time (the snapshot is taken at this same moment).
- Provider never responds → 30s timeout → `missed`, caller notified, provider's stale ring cleared.
- Either side disconnects mid-ring or mid-call → treated as an end/cancel, other side always notified, `callRegistry` always cleaned up (no orphaned entries).
- A relay event (`call:offer`/`answer`/`ice-candidate`/`end`/`accept`/`reject`) referencing a `callId` not in `callRegistry`, or from a socket that isn't one of its two participants → rejected with `call:error`, never silently dropped and never relayed to the wrong party.
- Provider's rate changes while a call is `ongoing` → no effect on that call (`ratePerMinuteSnapshot` is fixed at initiation).

## Testing

Jest + `socket.io-client`: each test file spins up a real `http.createServer` + Socket.IO server on an ephemeral port (plus `mongodb-memory-server`, matching Phase 1's pattern), connects two authenticated test clients (caller/provider), and drives: full happy path (initiate → ring → accept → offer/answer/ICE relay → end), reject path, timeout path (with Jest fake timers or a shortened test-only timeout), offline-target rejection, busy rejection, insufficient-balance rejection, disconnect-mid-call cleanup, and relay-to-wrong-party rejection.

`turnService.generateTurnCredentials` is pure logic (HMAC + string formatting) — unit tested directly without any socket/DB involvement, verifying the credential is a valid HMAC-SHA1 of the username under the configured secret and that the username's embedded timestamp matches the configured TTL.

`GET /api/providers` and `GET /api/turn-credentials` are verified manually via `/api-docs` and `curl`, consistent with Phase 1's approach to REST endpoints in this project.
