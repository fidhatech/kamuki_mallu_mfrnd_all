# Chat — Implementation Guide

Covers `/api/chat/*` and the `chat:*` Socket.IO events: 1:1 messaging between a user and a creator, billed per minute as a timed session, with image and video attachments that expire after 24 hours.

> **Read this first: chat does not reach a backgrounded phone.** Push notifications are Phase 6 and are not built. A socket dies when the OS suspends the app, so a message sent to someone whose app isn't in the foreground arrives only when they next open it and the socket reconnects. That is a real product gap, not something the app can work around. Plan the UX accordingly (and see **Reconnecting** below, which is what makes the catch-up correct when they do come back).

---

## The shape of it

**Chat is a call that you type.** It is a timed session billed per minute at the creator's `chatPerMinute`, with the same lifecycle a call has: it starts, it ticks, it ends — because the user ended it, because the wallet ran dry, because nobody typed for three minutes, or because the server restarted.

Three objects:

| | What it is | Lifetime |
|---|---|---|
| **Thread** | The conversation. Exactly one per (user, creator) pair | Forever |
| **Session** | One billed stretch of talking inside a thread | Minutes |
| **Message** | A row in the thread, optionally tagged with the session it belonged to | Forever (attachments: 24h) |

REST carries the inbox and the history. The socket carries everything live. You need both — a chat screen that only listens to the socket has no history, and one that only polls REST is not a chat.

---

## Free chat is a real case

When a creator's `chatPerMinute` is `0`, **no session is created and no billing runs at all**. `chat:session:start` replies with `sessionId: null, free: true` and messaging works immediately.

Handle this branch explicitly. A client that waits for a `sessionId` before enabling the composer will hang forever on a free creator, and a client that shows a "0/min · 0 minutes billed" banner looks broken. Show nothing, or "Free".

---

## Connecting

Same socket, same auth as calling — one connection carries both:

```js
const socket = io(BASE_URL, { auth: { token } });   // auth, not a header
```

Register the `chat:*` and `call:*` handlers on the same socket. See `calling.md` for the connection details.

---

## The lifecycle

```
POST /api/chat/threads { creatorId }         → thread (idempotent)
GET  /api/chat/threads/{id}/messages         → history, newest first

socket ── chat:session:start { creatorId } ─────────▶
       ◀── chat:session:started { sessionId, ratePerMinute, threadId }

       ── chat:message:send { threadId, body, clientMessageId } ──▶
       ◀── chat:message:ack  { clientMessageId, messageId, createdAt }
       ◀── chat:message:new  <the persisted message>
                                          (peer also receives chat:message:new)

       ◀── chat:session:billing-tick { minutesBilled, payerBalance }   every minute

       ── chat:session:end { sessionId } ──▶
       ◀── chat:session:ended { reason, minutesBilled }
```

---

## REST

### `POST /api/chat/threads`

`{ creatorId }` → the thread, new or existing. Idempotent. Users only.

**This checks only that the creator is reachable — approved and not blocked. It does not check the wallet.** Reading your own conversation must keep working when you're out of credits. Affordability is decided when a session starts.

`403` blocked or not a user · `404` no such creator, or not approved.

### `GET /api/chat/threads` — the inbox

Most recently active first, cursor-paginated. Works for both sides; `peer` is always the other person.

```json
{
  "threads": [
    { "id": "6a9e...", "userId": "...", "creatorId": "...",
      "peer": { "id": "...", "name": "Aria", "displayName": "Aria", "profilePhotoId": "..." },
      "lastMessageAt": "2026-09-05T18:44:12.000Z",
      "lastMessagePreview": "see you then",
      "unreadCount": 2 }
  ],
  "nextCursor": null
}
```

`unreadCount` is already scoped to the caller's side — don't pick between two counters, there is only one in the response.

`peer.profilePhotoId` is an id, not a URL. Resolve it with `GET /api/media/{id}/view-url` and cache by id; the inbox does not presign it for you, because most inboxes render an avatar you already have.

### `GET /api/chat/threads/{id}/messages`

Newest first, cursor-paginated (default 30). A chat screen loads the bottom of the transcript and pages **backwards**, which is why the order is descending — reverse it for display.

```json
{
  "messages": [
    { "id": "...", "threadId": "...", "senderId": "...", "type": "text",
      "body": "see you then", "mediaId": null, "media": null, "mediaExpired": false,
      "sessionId": "6a9f...", "clientMessageId": "c-17", "readAt": null,
      "createdAt": "2026-09-05T18:44:12.000Z" }
  ],
  "nextCursor": "eyJ2IjoiMjAyNi0..."
}
```

Message `type` is `text`, `image`, `video` or **`system`**. System messages are written by the server to record what happened — "Session ended — 4 minute(s) billed". Render them centred and muted, not as a bubble from either party. They are how a user sees what a conversation cost without leaving it.

### `POST /api/chat/threads/{id}/read`

`{ upToMessageId? }` → `{ threadId, unreadCount, readAt }`.

Pass `upToMessageId` — the last message the client actually rendered. The counter is **recounted**, not zeroed, so a message that arrived while the user was reading stays unread. Omitting it marks everything read, which is wrong if anything landed in the last few hundred milliseconds.

### `GET /api/chat/sessions/{id}`

One billed session: `ratePerMinute`, `minutesBilled`, `startedAt`, `endedAt`, `endReason`. Visible to both participants. Use it for a receipt screen.

---

## Socket events

### Client → server

| Event | Payload | Notes |
|---|---|---|
| `chat:session:start` | `{ creatorId }` | Runs the access check, creates the session, starts billing |
| `chat:session:end` | `{ sessionId }` | Either party |
| `chat:message:send` | `{ threadId, type?, body?, mediaId?, clientMessageId? }` | `type` defaults to `text` |
| `chat:message:read` | `{ threadId, upToMessageId }` | Socket twin of the REST endpoint; also notifies the peer |
| `chat:typing` | `{ threadId, isTyping }` | Not persisted |

### Server → client

| Event | Payload |
|---|---|
| `chat:session:started` | `{ sessionId, threadId, ratePerMinute, startedAt, free?, resumed? }` |
| `chat:session:billing-tick` | `{ sessionId, minutesBilled, payerBalance }` |
| `chat:session:ended` | `{ sessionId, reason, minutesBilled }` |
| `chat:message:new` | the persisted message (same shape as REST) |
| `chat:message:ack` | `{ clientMessageId, messageId, createdAt, duplicate }` |
| `chat:message:read` | `{ threadId, upToMessageId, readerId }` |
| `chat:typing` | `{ threadId, userId, isTyping }` |
| `chat:error` | `{ code, message }` |

### `chat:error` codes

| `code` | Meaning | What to do |
|---|---|---|
| `creator_unavailable` | Not approved, or not accepting chats | "Not available right now." Disable the composer |
| `blocked` | Either party blocked the other | Leave the thread. Don't explain |
| `subscription_required` | Chat is subscribers-only for this creator | Subscribe CTA |
| `insufficient_balance` | Can't cover one minute | Top-up CTA |
| `session_inactive` | Sending into a paid thread with no live session | Start a session, then resend |
| `not_found` | Thread or session doesn't exist for you | Refetch the inbox |
| `forbidden` | e.g. an attachment you don't own | App bug — log it |
| `invalid_payload` | Malformed | App bug — log it |
| `rate_limited` | Too many events | Back off |

---

## Optimistic sending, and getting the reconciliation right

This is the part that makes chat feel instant, and the part most likely to produce duplicates.

**Always send a `clientMessageId`.** A UUID you generate. It does two things: it lets you match the ack back to the row you optimistically drew, and it makes a retry safe — the server persists it with a unique index, so re-sending the same `clientMessageId` returns the **original** message with `duplicate: true` instead of posting a second one.

The flow:

```js
function sendText(threadId, body) {
  const clientMessageId = crypto.randomUUID();

  // 1. Draw it immediately, in a pending state.
  addToTranscript({ clientMessageId, body, senderId: me, status: "sending",
                    createdAt: new Date() });

  socket.emit("chat:message:send", { threadId, type: "text", body, clientMessageId });

  // 2. If no ack arrives, it's not lost — it may or may not have landed.
  setTimeout(() => markStalled(clientMessageId), 10_000);
}

socket.on("chat:message:ack", ({ clientMessageId, messageId, createdAt }) => {
  // 3. Promote the optimistic row: give it the server's id and timestamp, and re-sort.
  reconcile(clientMessageId, { id: messageId, createdAt, status: "sent" });
});

socket.on("chat:message:new", (message) => {
  // 4. Your own messages come back here too. Match on clientMessageId FIRST, then id.
  if (message.clientMessageId && hasOptimistic(message.clientMessageId)) {
    return reconcile(message.clientMessageId, { ...message, status: "sent" });
  }
  if (hasMessage(message.id)) return;   // already have it
  appendToTranscript(message);
});
```

Four rules that keep this honest:

1. **Key the transcript by server `id`, with `clientMessageId` as a secondary index** while a message is in flight. Not by array position.
2. **Take the server's `createdAt`, not the device's.** Phone clocks are wrong, sometimes by minutes, and message order comes from the server's timestamps. Re-sort on ack.
3. **`chat:message:new` for your own message is not a duplicate.** You get both the ack and the broadcast. Match `clientMessageId` before deciding anything is new.
4. **A missing ack does not mean the message failed.** The server persists *before* broadcasting, so a message may exist while your ack was lost in a dropped socket. Retry with the **same** `clientMessageId` — that is exactly what it is for. Never generate a new one for a retry; that is how you get two of the same message.

Show three states: sending (grey), sent (a tick), failed (a retry affordance). Do not silently drop a failed one.

---

## Reconnecting and catching up

The socket will drop — backgrounding, tunnels, handover. When it comes back:

```js
socket.on("connect", async () => {
  // 1. Re-fetch the newest page of the open thread and merge by id.
  const { messages } = await api(`/api/chat/threads/${threadId}/messages?limit=50`);
  mergeIntoTranscript(messages);   // dedupe by id

  // 2. Re-fetch the inbox — unread counts and previews will have moved.
  refreshInbox();

  // 3. The session did NOT survive. Start a new one if the user wants to keep talking.
  //    A disconnect ends the billed session server-side, on purpose: a user whose phone
  //    lost signal must not keep paying by the minute.
  setSessionState("ended");
});
```

Three things to internalise:

- **Backfill over REST, not over the socket.** There is no "replay missed events" event. The transcript endpoint is the source of truth; the socket is only for what happens while you're watching.
- **Merge by server `id` and dedupe.** You will re-receive messages you already have.
- **Your session is gone.** A dropped socket ends the session with `ended_by_participant`. Do not assume you can carry on sending — a paid thread will answer `session_inactive`. Prompt the user to resume, showing what the last session cost.

If the thread was open when the socket dropped, resume politely: catch up the transcript first, *then* offer "Resume chat · {rate}/min". Auto-starting a billed session on reconnect spends the user's money without asking.

---

## Billing, as the user experiences it

- `chat:session:billing-tick` arrives once a minute with `minutesBilled` and `payerBalance`. Show a live "12 credits · 4 min" strip. Both sides get it — the creator sees what they're earning.
- **The first minute is charged one minute after the session starts**, not at the start. A session ended after 40 seconds bills nothing. Don't show "1 min" the moment it opens.
- **No partial minutes, ever.** A refused minute is refused whole — nothing is charged for it.
- When the wallet can't cover the next minute, the session ends by itself with `reason: "insufficient_balance"`. The app finds out via `chat:session:ended`, not via a failed send. Handle it as a state change: close the composer, show the top-up CTA, keep the transcript.
- `payerBalance` is authoritative — use it to update the wallet display rather than re-fetching.

### The end reasons

| `reason` | What happened | What to show |
|---|---|---|
| `ended_by_participant` | Someone ended it, or a socket dropped | "Session ended · 4 min · 40 credits" |
| `insufficient_balance` | The wallet ran out mid-session | The same, plus a top-up CTA |
| `idle_timeout` | Nobody typed for 3 minutes (`CHAT_IDLE_TIMEOUT_MS`) | "Session ended after a quiet stretch" |
| `server_restart` | The backend restarted | Same as ended; offer to resume |

**Warn before the idle timeout.** Three minutes of silence is easy to hit mid-conversation while someone finds a photo. A quiet "Still there? The session ends in 30s" beats a session that vanishes. The timer resets on every message from either side.

---

## Attachments

1. Upload with `kind: "chat_attachment"` — see `media-uploads.md`.
2. Confirm it.
3. `chat:message:send` with `{ threadId, type: "image" | "video", mediaId }`.

The recipient's `chat:message:new` already carries a resolved `media.url`. No extra request.

**They expire after 24 hours.** After that, the message stays in the transcript with `media: null, mediaExpired: true`, and the API refuses to serve a URL. Render a "photo expired" placeholder — it is a normal state, not an error. If you cache decoded images, evict on the media's `expiresAt`, or a user will keep seeing something the product said it deleted.

You can only attach media **you** uploaded (`forbidden` otherwise), and only after confirming the upload.

---

## Building the two screens

**The inbox.** `GET /api/chat/threads` on open and on focus. Keep the socket connected while it's visible: `chat:message:new` for a thread not currently open should bump that row's preview and unread count in place. Cursor-paginate on scroll.

**The thread.** On open: `POST /api/chat/threads` (idempotent, gets you the id), then `GET .../messages?limit=30`. Mark read with `upToMessageId` when messages become visible, not when the screen opens. Start a session only when the user actually intends to talk — a session starting on screen-open charges someone for reading old messages.

**The creator side** is the same endpoints with the roles swapped. A creator cannot open a thread — only a user can start one — but a creator replies inside a session the user is paying for, using the same `chat:message:send`.

---

## Things not to do

- **Don't send without a `clientMessageId`.** You lose both reconciliation and retry safety.
- **Don't generate a new `clientMessageId` for a retry.** That is how you send twice.
- **Don't treat a missing ack as a failed send.** Retry the same id and let the server decide.
- **Don't use the device clock for ordering.** Use the server's `createdAt`.
- **Don't start a billed session on screen-open or on reconnect.** Ask.
- **Don't wait for a `sessionId` on a free creator.** It is `null` by design.
- **Don't poll for new messages.** Use the socket; use REST only to backfill.
- **Don't promise message delivery to a closed app.** Push notifications don't exist yet.
