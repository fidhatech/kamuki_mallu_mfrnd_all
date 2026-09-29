# Push Notifications — Implementation Guide

Firebase Cloud Messaging (FCM), Android-first. This is a live contract — cross-check
`/api-docs` if anything here looks stale.

A push is a **nudge, never a source of truth**. Every event below also reaches the client by
socket or by the next fetch; a push that arrives late, twice, or never changes nothing but
whether the phone buzzed. Build every screen so it is correct without one.

## Registering a device

```
POST   /api/devices          { token, platform: "android" | "ios" }   → 200 device row
DELETE /api/devices/{token}                                            → 204
```

Either phone role, bearer auth.

- **Call `POST` on every sign-in, every app start with a restored session, and on every
  `onTokenRefresh`.** It is idempotent on `token`. Tokens rotate; a stale one silently stops
  receiving.
- A token already registered to another account **moves** to the caller — a phone that
  changes hands stops getting the previous account's notifications.
- **Call `DELETE` on sign-out, before discarding the bearer token.** URL-encode the token (it
  contains `:`). Always `204`, even for a token that isn't yours. Also delete the token
  on-device (`FirebaseMessaging.deleteToken()`), so an offline sign-out still points at
  nothing.
- The response never echoes the token; it carries a `tokenPreview`.

Tokens FCM reports as uninstalled/invalid are pruned server-side on the next send.

## Messages

Every push is **data-only** — there is no FCM `notification` block, so nothing is auto-drawn
by the OS. The app draws every notification itself (the Flutter app routes all of them through
`CallNotificationService`). All values are strings. Every message carries `type` and `sentAt`
(epoch ms); every displayable one carries server-written `title` and `body`.

| `type` | To | Extra fields | Android priority | Notes |
|---|---|---|---|---|
| `call` | creator | `callId, callerId, callerName, callType, expiresAt` | high, TTL = ring timeout | Show the full-screen incoming call. Drop it if `expiresAt` has passed. Ignore in the foreground — the socket rings. |
| `call_ended` | creator | `callId, reason` (`answered` \| `rejected` \| `missed` \| `cancelled` \| `ended_by_participant`) | high | Dismiss the incoming-call notification. Sent to every device, so a second phone stops ringing once one answers. |
| `chat_message` | the peer | `threadId, messageId, senderId, senderName` | high, collapse `chat_{threadId}` | `body` is a 120-char preview, or "📷 Photo" etc. Skip if that thread is on screen. |
| `new_subscriber` | creator | `subscriptionId, userId` | normal | |
| `subscription_expiring` | user | `subscriptionId, creatorId, expiresAt` (ISO) | normal | Once per period, ~24h before expiry (`SUBSCRIPTION_EXPIRY_WARNING_HOURS`). Renewing re-arms it. |
| `withdrawal_update` | creator | `withdrawalId, status` (`paid` \| `rejected` \| `failed`), `credits` | normal | Once per request, on its terminal transition. |
| `new_content` | active subscribers | `contentId, creatorId` | normal, collapse `content_{creatorId}` | Fan-out in 500-token batches, never blocks the publish. Skips anyone on either side of a block. |
| `test` | anyone | — | high | Sent from the admin console's Notifications page. |

## Calls to a backgrounded creator

This is what push exists for, and the backend changed to support it:

1. `call:initiate` no longer answers `provider_offline` for a creator who has **no socket but
   a registered device** (and push is configured). The call is created and rings by push.
2. When the creator's app connects a socket while a call to them is still ringing, the server
   **re-emits `call:ring`** on that socket. So tapping the notification just opens the app;
   the normal `call:ring` → accept path takes over. There is no separate "accept from push"
   API.
3. A creator's socket dropping mid-ring (the OS suspending the app) no longer marks the call
   missed if they can still be woken — the ring timeout decides.
4. A stale socket dropping *after* the same account reconnected no longer ends that account's
   call or chat session.

## Notification buttons (Android)

| Notification | Button | What it calls | Opens the app? |
|---|---|---|---|
| Incoming call | **Answer** | nothing directly — the app opens, the server re-sends `call:ring`, and the app accepts it on arrival | yes |
| Incoming call | **Decline** | `POST /api/calls/{id}/reject` → 204, or 404 if it already stopped ringing | no |
| Chat message | **Reply** (inline text) | `POST /api/chat/threads/{id}/messages` `{ body, clientMessageId }`, then `/read` | no |
| Chat message | **Mark as read** | `POST /api/chat/threads/{id}/read` `{ upToMessageId }` | no |

The two POSTs are REST twins of `call:reject` and `chat:message:send` for a process with no
socket, sharing the exact same code (`rejectCall`, `sendMessage` in `src/realtime/`). So a reply
passes the same access check, and a paid chat still needs a live session: without one the reply
gets **409** and the app shows "Reply not sent — start a chat session in the app". There is no
Renew button on "subscription ending": nothing that spends credits happens in one tap from a
lock screen.

Android needs `com.dexterous.flutterlocalnotifications.ActionBroadcastReceiver` declared in the
app manifest for the buttons that don't open the app. The plugin doesn't declare it itself.

## Deep links

Because messages are data-only, FCM's `onMessageOpenedApp` / `getInitialMessage` never fire
for a tap — those are for FCM-drawn notifications. Put the push `data` in the local
notification's payload and route from the local-notification tap callback (and
`getNotificationAppLaunchDetails()` for a cold start).

## When push is off

Without `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` on the
backend, nothing is sent (logged once) and every triggering request behaves exactly as before.
Without `android/app/google-services.json` in the app build, Firebase init fails, is caught,
and the app keeps its "keep the app open" warnings. Admins see which it is on the
**Notifications** page of the admin console.
