# Handoff — Firebase push notifications: not started, fully scoped

Last updated: 2026-09-16. Meant to be read cold, in a fresh session with no prior context.
This is a **task briefing**, not a "what shipped" report — nothing described below exists yet.
See also `HANDOFF-RAZORPAYX-PAYOUTS.md` — also not started, independent of this task except
for one notification type (withdrawal settled/rejected) that depends on it; see that section
below.

## What this task is

`frontend/BACKEND_REQUIREMENTS.md`'s **Gap 9 — Push notifications** calls this the single
biggest reason the product doesn't actually work today: *"a backgrounded socket is a dead
socket, so an incoming call does not ring a phone that isn't in the foreground... In practice
that means the calling feature does not work."* Same for chat. A creator has to keep the app
open and on-screen to earn anything.

This task wires Firebase Cloud Messaging (FCM) end to end — device registration, a backend
push service, and client-side background/foreground handling — for five notification types,
built to the same robustness bar as the top-up and indexing work (provider containment,
graceful degradation when unconfigured, fire-and-forget that never breaks the request that
triggered it, tests that mock the SDK at the module boundary).

**Scope decisions already made** (the user answered these directly — do not re-litigate,
implement):

1. **Android-first, iOS deferred.** True reliable call-wake on iOS needs PushKit (VoIP push) +
   CallKit — a paid Apple Developer account, a VoIP push certificate, and native iOS work well
   beyond FCM. Design the backend's device/push model so iOS slots in later (a `platform` field
   on the device row, a push provider seam) without a rework, but do not build the iOS-specific
   native pieces now.
2. **No Firebase project exists yet.** The user will create it and hand over
   `google-services.json` **later** — "I will add them later if possible." Build everything so
   it degrades gracefully without it: the backend push service must detect an unconfigured
   Firebase Admin SDK and no-op (log once, never throw), exactly like `storage/providers/s3.js`
   already does for a missing S3 bucket. Do not block other work on getting the credentials
   first — write the code, leave the actual `google-services.json` drop-in and a live end-to-end
   test as the final, clearly-marked step.
3. **Five notification types, not just the two blocking ones**:
   - Incoming call (blocking — Gap 9's whole reason for existing)
   - New chat message (blocking — same)
   - Subscription events: expiring soon (to the user), new subscriber (to the creator)
   - Withdrawal settled / rejected (**depends on `HANDOFF-RAZORPAYX-PAYOUTS.md`** — that task
     doesn't exist yet either; either do payouts first, or build this notification type's
     *hook point* now as a no-op TODO the payouts work fills in, whichever the fresh session's
     actual task ordering ends up being)
   - New content from a subscribed creator

## Read first

- `frontend/BACKEND_REQUIREMENTS.md`, **Gap 9** (push notifications, the proposed
  `POST/DELETE /api/devices` contract and the three push-trigger examples) and **Gap 13**
  (presence — related but explicitly out of scope here, lower priority, socket-only).
- `frontend/lib/core/notifications/call_notification_service.dart` — the **already-built**
  local-notification display for an incoming call (full-screen intent, dedicated high-priority
  Android channel, `flutter_local_notifications`). This is what an FCM background handler
  should call into for a call push — do not duplicate this logic, reuse it.
- `frontend/lib/core/config/app_config.dart`'s `pushNotificationsEnabled` flag (currently
  `false`) and the comment on it — flipping it to `true` is the last step, not the first.
- `backend/src/realtime/callHandlers.js:85` — `io.to(getSocketId(providerId)).emit("call:ring",
  {...})` — where a push must also fire alongside the socket emit.
- `backend/src/realtime/chatHandlers.js:261-262` — `chat:message:new` emitted to both sides —
  the peer's emit is where a push fires.
- `backend/src/services/subscriptionService.js`'s `subscribe()` (new subscriber → push the
  creator) and `backend/src/services/contentService.js`'s `createContent()` (new content →
  push every active subscriber, fan-out).

## Architecture — mirror the topup work's patterns exactly

- **Provider containment**: `backend/src/services/push/providers/firebase.js` — the ONLY
  module that imports the Firebase Admin SDK or reads its credentials, exactly like
  `otp/providers/msg91.js`, `storage/providers/s3.js`, `topup/providers/razorpay.js`.
  `isConfigured()` checks whether the service-account env vars are present; `.env.example`
  needs a comment explaining what's disabled without them (no push ever leaves the server —
  calls and chat still work over the socket when both sides are already in the app, they just
  can't wake a backgrounded one).
- **A `pushService.js` orchestration layer** (mirrors `topupService.js` sitting above the
  provider): `sendToUser(userId, { type, data, notification? })` — looks up every `Device` row
  for that user, calls the provider's multicast send, and **prunes any token FCM reports as
  invalid/unregistered** (`messaging/registration-token-not-registered` or equivalent — a
  well-known FCM failure mode as tokens rotate/apps get uninstalled; leaving dead tokens around
  means every future send retries against them forever).
- **Fire-and-forget, never blocks or breaks the triggering request** — same principle as
  `auditService.js`'s `audit()`: a failed push send is worth a logged warning, never a 500 on
  the call/message/subscribe/publish request that triggered it. Don't `await` a push send
  inline in a hot path if it can be avoided; at minimum wrap it so its rejection can never
  propagate.
- **Data-only FCM messages, not `notification`-block messages, for every type** — let the
  client's own handler decide what to show and how, via the exact same
  `flutter_local_notifications` display pipeline `CallNotificationService` already
  demonstrates. This avoids inconsistent default-tray behavior across Android OEMs and keeps
  one single display/deep-link code path instead of two (FCM's own auto-display vs the app's).
- **New model**: `backend/src/models/Device.js` — `userId`, `token` (unique — a token maps to
  exactly one row; re-registering the same token just updates `userId`/`lastSeenAt`, handling
  the "different account logged in on the same physical device" case correctly), `platform`
  (`"android"` only for now, but don't hardcode the enum to a single value — `ios` is coming),
  `lastSeenAt`. Index: `{ userId: 1 }` for fan-out lookups, unique on `token`.
- **Endpoints** (creator/user, both roles — mount in whichever router already handles
  authenticated-either-role concerns, check if one exists or add to both `provider.route.js`
  and a user-equivalent, or a new shared `device.route.js` under `requireAuth` with no role
  restriction):
  ```
  POST   /api/devices   { token, platform }   → upsert (idempotent on token)
  DELETE /api/devices/:token                  → unregister (call on logout — see below)
  ```
- **Logout must unregister the device** (`frontend/lib/controllers/auth_controller.dart:114`,
  `logout()`) — before clearing the stored token, call `DELETE /api/devices/:token`. Otherwise
  a shared/reused device keeps receiving a former account's pushes after a different user logs
  in on it — a real privacy bug, not just a cleanliness one.
- **Subscription-expiring-soon needs new infrastructure**: nothing in this backend currently
  does periodic/scheduled work — `sessionBillingService.js`'s and `chatHandlers.js`'s
  `setInterval` timers are per-active-session ticks, not a platform-wide sweep. This one
  genuinely needs a daily sweep job (a plain `setInterval` matching this codebase's existing
  lightweight style is probably enough — no new dependency needed unless precise wall-clock
  scheduling matters more than "roughly once a day"). Add `expiryNotifiedAt` (or similar) to
  `Subscription` so the sweep doesn't re-notify the same expiring subscription every run.
- **Fan-out for new-content**: could be many subscribers. FCM multicast caps at 500 tokens per
  call — batch. Don't make the creator's publish-post request wait on notifying every
  subscriber; this is the clearest case in this task for genuinely async/background work, not
  just "don't await inline."

## Client side (Android only for this task)

- Add `firebase_core` + `firebase_messaging` to `frontend/pubspec.yaml`. Flutter is at
  `~/development/flutter/bin` (not on PATH — see `HANDOFF-RAZORPAYX-PAYOUTS.md`'s note), so
  `export PATH="$HOME/development/flutter/bin:$PATH"` before `flutter pub get`. **This will
  fail to build against real Firebase services until `google-services.json` is dropped into
  `frontend/android/app/`** and the `google-services` Gradle plugin is wired into
  `android/build.gradle` (classpath) and `android/app/build.gradle` (apply plugin) — that's
  the user-provided step; everything else can be built and unit-tested around it.
- Request `POST_NOTIFICATIONS` at runtime (Android 13+, same as `CallNotificationService`
  already does for its own channel).
- On login and app start: get the FCM token, `POST /api/devices`. On
  `FirebaseMessaging.instance.onTokenRefresh`: re-register — **tokens rotate**, this is not
  optional.
- `FirebaseMessaging.onBackgroundMessage` must be a **top-level function** (a Flutter/Dart
  platform-channel requirement, not a class method) that routes on `message.data['type']` to
  the right local-notification builder — reuse `CallNotificationService` for `call`, build
  small equivalents for `chat_message`, `subscription_expiring`, `new_subscriber`,
  `withdrawal_settled`, `new_content`.
- Deep-linking: a tapped notification needs to navigate to the right screen (incoming call →
  `CallView`, message → the right chat thread, etc.) — wire via
  `FirebaseMessaging.onMessageOpenedApp` (app backgrounded) and `getInitialMessage()` (app was
  killed) into GetX navigation.
- Last step: flip `AppConfig.pushNotificationsEnabled` to `true`, and remove the explicit
  "notifications aren't live yet" warnings Gap 9 mentions exist in the creator console and chat
  inbox.

## Edge cases this needs to cover

- **Firebase not configured** (no credentials yet, per decision #2 above) → every send is a
  silent no-op with a one-time warning log, never a throw — the call/chat/subscribe/publish
  request it's attached to must succeed exactly as if push didn't exist.
- **Invalid/expired token at send time** → prune the `Device` row (see pushService above).
- **Multiple devices per user** → fan out to all of them; a user with a phone and a tablet gets
  both. Never silently push to only the "first" or "last" registered device.
- **Logout / account switch on a shared device** → unregister on logout (see above). A device
  token surviving a logout and pushing the new account's notifications to whoever's still
  logged in on that physical phone is the specific bug to prevent.
- **Push failure must never break the primary request** — repeated from above because it's the
  single easiest thing to get wrong under time pressure: a call must still ring over the
  socket, a message must still send, a subscribe must still succeed, even if every push call
  in the whole chain throws.
- **Duplicate/replay tolerance**: a push is a best-effort nudge, not a source of truth — the
  app must keep working correctly (via socket events, via polling, via pull-to-refresh) if a
  push never arrives at all, arrives late, or arrives twice. Don't let any push become the only
  way a piece of state reaches the client.
- **Fan-out scale for new-content**: batch at FCM's 500-token multicast limit; don't block the
  publishing creator's request on the full fan-out completing.

## Testing

Same split as the topup work: a provider-level test file mocking the Firebase Admin SDK at the
module boundary (token pruning logic, multicast batching, graceful no-op when unconfigured —
real logic, no network), and a service/route-level test file mocking the whole
`push/providers/firebase.js` file (device registration idempotency, the actual trigger points
in `callHandlers.js`/`chatHandlers.js`/`subscriptionService.js`/`contentService.js` firing with
the right payload shape, and that a push failure never fails the parent request). Use
`tests/helpers/testDbReplSet.js` only if a change here ends up needing a transaction (device
registration/deletion shouldn't); otherwise the plain `testDb.js` helper is fine.

## Conventions to not forget

- `@swagger` JSDoc block on the two new device endpoints.
- `.env.example` gets the new Firebase service-account variables with a comment on what breaks
  without them.
- Cursor pagination doesn't apply here (no list endpoints), but if an admin-visible "device
  count per user" or similar ever gets added, follow the existing pattern anyway.
