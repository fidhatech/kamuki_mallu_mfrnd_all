# Phase 5: Creator Platform — Profiles, Content, Subscriptions, Chat, Media

Date: 2026-09-05
Status: Approved

## Context

Phases 1–4 built accounts, a wallet ledger, WebRTC calling with per-minute billing, and phone+OTP auth. What exists is a calling utility. This phase turns it into the actual product: creators with real profiles who publish content, set their own prices, and earn from three independent streams — **content subscriptions**, **paid chat**, and **paid calls**.

Two apps consume this backend (a user app and a creator app). Neither is built here, but every endpoint and socket event is designed for them, and this phase ships a frontend implementation guide detailed enough for both teams to work without asking us questions.

## The organizing principle

The creator sets their own terms for everything. Confirmed decisions:

- **Chat is a timed session billed per minute**, exactly like a call.
- **Each creator decides, per feature**, whether audio / video / chat is open to anyone with balance or restricted to subscribers.
- **Each creator decides, per content item**, whether a paid unlock is permanent or time-limited.

Left unmanaged, that granularity sprays conditionals through every handler. So it is centralized: one `accessService` answers *can this user do this thing with this creator right now*, and every call site — REST and socket — asks it rather than re-deriving the rules. Adding a fourth billable feature later means adding a case there, not auditing the codebase.

## Goals

- Rich creator profiles with photos, bio, and per-feature pricing and access rules.
- Content posts (photo/video) gated as public, subscriber-only, or individually paid.
- Weekly subscriptions per creator, paid from the wallet.
- 1:1 chat over Socket.IO with text and media, billed per minute as a timed session.
- Chat media stored in S3 and deleted after ~24 hours.
- A discovery feed the user app's home screen can render.
- Direct-to-S3 uploads — media bytes never pass through Node.
- Cursor pagination on every list endpoint.
- Full `@swagger` docs and a frontend implementation guide covering REST, sockets, and WebRTC.

## Non-goals (explicitly deferred)

- **Real payment gateway.** Topup keeps a provider-adapter seam (mirroring the OTP channel design) with a dev-only provider behind it. Wiring Razorpay/Stripe is additive and does not change any model here.
- **Creator payouts and KYC** — Roadmap Phase 8. Earnings accumulate in the wallet ledger; withdrawal is a later phase.
- **Voice chat rooms** — Roadmap Phase 10; needs an SFU.
- **AI companion** — Roadmap Phase 11, independent.
- **Full moderation queue** — Phase 12. This phase ships the `moderationState` fields and admin approve/reject endpoints they need, plus user-level **blocking** (non-negotiable in a chat product), but not the reporting dashboard.
- **Push notifications** — Roadmap Phase 6, and a genuine prerequisite for chat and calls to work on a real phone. Sockets alone do not wake a backgrounded app. Flagged again here because chat makes it more urgent, not less.

## A note on gender

You've said creators are female and users are male. That is a **product convention, not a schema constraint**, and the recommendation is to keep it that way: `role` stays `user` / `service_provider`, and `gender` becomes an optional profile field used for display and filtering.

Encoding it into the role enum would mean a schema migration the first time the product admits any exception (a male creator, a female user, a non-binary user, a market where this framing does not apply), and it puts a protected characteristic into an authorization decision, which is where it causes legal and moderation problems. As a profile field it costs nothing today and constrains nothing tomorrow.

---

## Data models

All under `backend/src/models/`. Existing models keep their current shape unless noted.

### `ServiceProviderProfile` — extended

Currently just `userId` + two rates. Becomes the creator's whole public identity and rulebook.

| Field | Type | Notes |
|---|---|---|
| `userId` | ObjectId ref User | unique, unchanged |
| `displayName` | String | falls back to `User.name` |
| `bio` | String | max 500 chars |
| `profilePhotoId` | ObjectId ref Media | must be an approved `profile_photo` |
| `coverPhotoId` | ObjectId ref Media | optional |
| `gender` | String enum | `female` \| `male` \| `other`, optional |
| `dateOfBirth` | Date | optional; only a derived `age` is ever exposed |
| `languages` | [String] | indexed, for filtering |
| `categories` | [String] | indexed, for filtering |
| `pricing.audioPerMinute` | Number ≥ 0 | credits |
| `pricing.videoPerMinute` | Number ≥ 0 | credits |
| `pricing.chatPerMinute` | Number ≥ 0 | credits |
| `pricing.subscriptionWeekly` | Number ≥ 0 | credits; `0` means subscription is free |
| `access.audio` | String enum | `open` \| `subscribers_only` |
| `access.video` | String enum | `open` \| `subscribers_only` |
| `access.chat` | String enum | `open` \| `subscribers_only` |
| `availability.acceptingCalls` | Boolean | creator's own toggle, distinct from socket presence |
| `availability.acceptingChats` | Boolean | |
| `verification.state` | String enum | `unverified` \| `pending` \| `approved` \| `rejected` |
| `verification.voiceSampleId` | ObjectId ref Media | |
| `verification.reviewedBy` / `reviewedAt` / `rejectionReason` | | admin audit |
| `stats.subscriberCount` / `contentCount` / `totalEarnedCredits` | Number | denormalized counters |

**Migration:** `ratePerMinuteAudio` / `ratePerMinuteVideo` move into `pricing.*`. A startup migration copies existing values; the old fields are dropped afterward. `PATCH /api/provider/rate` keeps working as a thin alias so the test-frontend does not break.

**A creator is only discoverable when `verification.state === "approved"`.** This closes the gap flagged in the roadmap where any signup could immediately take calls.

### `Media` — new, shared

One model and one upload pipeline for every uploaded object. Separate models per media type would mean three near-identical presign flows.

| Field | Type | Notes |
|---|---|---|
| `ownerId` | ObjectId ref User | indexed |
| `kind` | String enum | `profile_photo` \| `cover_photo` \| `content` \| `chat_attachment` \| `voice_sample` |
| `s3Key` | String | unique |
| `mimeType`, `sizeBytes` | | validated against per-kind allowlists |
| `width` / `height` / `durationSec` | Number | client-supplied, optional |
| `status` | String enum | `pending` → `uploaded` → `failed` |
| `moderationState` | String enum | `not_required` \| `pending` \| `approved` \| `rejected` |
| `expiresAt` | Date, optional | set only for `chat_attachment` (+24h). **TTL index** |
| `deletedAt` | Date, optional | |

`status: "pending"` exists because a presigned upload can be issued and never completed. The row is created at presign time and confirmed by the client afterward; unconfirmed rows are swept.

### `Content` — new

| Field | Type | Notes |
|---|---|---|
| `creatorId` | ObjectId ref User | indexed with `publishedAt` |
| `caption` | String | max 2000 |
| `mediaIds` | [ObjectId ref Media] | 1–10 items |
| `previewMediaId` | ObjectId ref Media | optional blurred/teaser image shown to non-entitled users |
| `visibility` | String enum | `public` \| `subscribers` \| `paid` |
| `priceCredits` | Number | required when `visibility === "paid"` |
| `unlockMode` | String enum | `permanent` \| `timed` — **creator's choice per item** |
| `unlockDurationHours` | Number | required when `unlockMode === "timed"` |
| `moderationState` | String enum | `pending` \| `approved` \| `rejected` |
| `publishedAt` | Date | null until approved |
| `stats.viewCount` / `unlockCount` / `earnedCredits` | Number | |

### `ContentUnlock` — new

| Field | Notes |
|---|---|
| `userId`, `contentId`, `creatorId` | compound unique on `{userId, contentId}` |
| `pricePaid` | snapshot — a later price change never alters what was bought |
| `unlockedAt`, `expiresAt` | `expiresAt: null` means permanent |

For `timed` unlocks, re-purchasing after expiry updates the existing row rather than inserting a duplicate.

### `Subscription` — new

| Field | Notes |
|---|---|
| `userId`, `creatorId` | compound index; **partial unique on `{userId, creatorId}` where `status: "active"`** — one active subscription per pair, enforced by the database |
| `status` | `active` \| `expired` \| `cancelled` |
| `priceCredits` | snapshot at purchase |
| `startedAt`, `expiresAt` | weekly period |
| `autoRenew` | Boolean, default false |
| `cancelledAt` | |

Expiry is evaluated on read (`expiresAt > now`), not by a sweeper — a subscription that lapses at 3am must not require a cron job to become inactive. A scheduled job flips `status` to `expired` for reporting hygiene only, and correctness never depends on it having run.

### `ChatThread` — new

| Field | Notes |
|---|---|
| `userId`, `creatorId` | compound unique — exactly one thread per pair |
| `lastMessageAt`, `lastMessagePreview` | for the inbox list |
| `unreadForUser`, `unreadForCreator` | Number counters |
| `blockedBy` | ObjectId, optional — set when either party blocks |

### `ChatMessage` — new

| Field | Notes |
|---|---|
| `threadId` | indexed with `createdAt: -1` for pagination |
| `senderId` | |
| `type` | `text` \| `image` \| `video` \| `system` |
| `body` | String, max 4000 — for `text` and `system` |
| `mediaId` | ObjectId ref Media — for `image` / `video` |
| `sessionId` | ObjectId ref ChatSession, optional — which billed session it belongs to |
| `readAt` | Date, optional |

`system` messages record events inline: "Session started", "Session ended — 4 minutes billed", "Media expired".

### `ChatSession` — new

Deliberately parallel to `Call`, because it is the same problem.

| Field | Notes |
|---|---|
| `threadId`, `userId`, `creatorId` | |
| `status` | `active` \| `ended` |
| `ratePerMinuteSnapshot` | fixed at start; a mid-session price change never applies |
| `startedAt`, `endedAt`, `minutesBilled` | |
| `endReason` | `ended_by_participant` \| `insufficient_balance` \| `idle_timeout` \| `server_restart` |

### `Block` — new

| Field | Notes |
|---|---|
| `blockerId`, `blockedId` | compound unique |
| `reason` | optional |

A block hard-fails chat, calls, and subscription purchase in both directions.

### `PaymentOrder` — new (gateway-ready stub)

| Field | Notes |
|---|---|
| `userId`, `credits`, `amountMinor`, `currency` | |
| `provider` | `dev` today; `razorpay` / `stripe` later |
| `providerOrderId`, `providerPaymentId` | |
| `status` | `created` \| `paid` \| `failed` \| `refunded` |
| `idempotencyKey` | unique — a retried webhook must never double-credit |

---

## Services

### `accessService` — the centrepiece

```js
// Returns a structured verdict, never a bare boolean — the client needs to know WHY
// in order to render the right call to action (subscribe / top up / unblock).
canAccess({ userId, creatorId, feature })
  // feature: "audio" | "video" | "chat" | "content"
  // → { allowed: bool, reason: string|null, requires: "subscription"|"credits"|null,
  //     rate: number|null, subscription: {...}|null }
```

Evaluation order (first failure wins, and the order matters — a blocked user must not be told to top up):

1. Creator exists and `verification.state === "approved"` → else `creator_unavailable`
2. Either party has blocked the other → `blocked`
3. Feature not accepted right now (`availability.*`) → `creator_unavailable`
4. `access[feature] === "subscribers_only"` and no active subscription → `subscription_required`
5. Wallet cannot cover one minute at the current rate → `insufficient_balance`
6. Otherwise allowed

`contentAccessService.canView({ userId, contentId })` handles content separately since its rules differ per item: `public` → always; `subscribers` → active subscription; `paid` → an unexpired `ContentUnlock`.

### `sessionBillingService` — extracted, shared

`callHandlers.js` currently owns its billing interval inline. Chat needs identical behavior — per-minute debit and credit inside one Mongo transaction, force-end on insufficient balance, no trailing partial minute. Rather than duplicate that logic (and its subtle 422 handling), extract it:

```js
startBilling({ sessionId, sessionType, payerId, payeeId, ratePerMinute, onTick, onInsufficientBalance })
stopBilling(sessionId)
```

`callHandlers.js` is refactored onto it, which must leave all 227 existing tests green. This is the one piece of existing code this phase rewrites, and it is worth it: two divergent copies of billing is exactly how a platform ends up charging for one and not the other.

### `storageService`

- `createUploadUrl({ ownerId, kind, mimeType, sizeBytes })` → presigned PUT + `Media` row in `pending`
- `confirmUpload(mediaId)` → verifies the object exists in S3, flips to `uploaded`
- `getViewUrl(mediaId, ttl)` → presigned GET, short-lived (default 15 min)
- Per-kind allowlists and size caps; reject anything else at presign time

**Bytes never transit Node.** The client PUTs directly to S3 and GETs directly from S3. This is the difference between a backend that survives video chat attachments and one that does not.

**Chat media lifetime.** `Media.expiresAt` is set to +24h at presign. Three layers:
1. The API refuses to serve a view URL for an expired row — the app hides it on time regardless of S3.
2. A Mongo TTL index removes the row.
3. An S3 lifecycle rule on the `chat/` prefix expires the object. Documented in `infra/s3/lifecycle.json` with the `aws s3api` command to apply it.

Per your decision, deletion is best-effort ~24h: lifecycle sweeps run daily, so the object may survive up to ~48h even though the app stops serving it at exactly 24h. **If this becomes a privacy promise made to users in-app, that gap needs the scheduled worker instead** — worth revisiting before any "disappears in 24 hours" copy ships.

### `subscriptionService`, `contentService`, `chatService`, `topupService`

Standard shape. Two notes:

- Every credit movement goes through the existing `walletService.applyTransaction`, which stays the only thing that mutates a balance. New `WalletTransaction.type` values: `subscription_debit`, `subscription_credit`, `content_debit`, `content_credit`, `chat_debit`, `chat_credit`, `topup`.
- `topupService` uses a provider registry mirroring `services/otp/channels/` — `providers/dev.js` today, real gateways added as files later.

---

## REST API

All under `/api`, all with `@swagger` JSDoc. Cursor pagination everywhere (`?cursor=&limit=`), never offset.

### Creator profile — `/api/provider`
| Method | Path | Purpose |
|---|---|---|
| GET | `/me` | own full profile including unapproved content |
| PATCH | `/me` | update bio, photos, languages, categories, gender, DOB |
| PATCH | `/me/pricing` | set the four prices |
| PATCH | `/me/access` | set per-feature `open` / `subscribers_only` |
| PATCH | `/me/availability` | accepting calls / chats toggles |
| POST | `/me/verification` | submit voice sample for review |
| GET | `/me/earnings` | earnings summary + ledger |
| GET | `/me/subscribers` | paginated subscriber list |
| PATCH | `/rate` | **legacy alias**, kept so test-frontend keeps working |

### Discovery — `/api/creators`
| Method | Path | Purpose |
|---|---|---|
| GET | `/` | home feed. Filters: `online`, `category`, `language`, `maxAudioRate`, `hasContent`; sorts: `online`, `popular`, `new`, `price`. Approved creators only |
| GET | `/:id` | public profile + access verdict for the caller + content previews |
| GET | `/:id/content` | that creator's content, each item carrying the caller's entitlement |

### Content — `/api/content`
| Method | Path | Purpose |
|---|---|---|
| POST | `/` | create a post (creator) |
| GET | `/:id` | one post — media URLs only if entitled |
| PATCH | `/:id` | edit caption/visibility/price (creator) |
| DELETE | `/:id` | soft delete |
| POST | `/:id/unlock` | pay to unlock; idempotent if already unlocked |
| GET | `/feed` | subscribed-creator feed for the user's home |

### Subscriptions — `/api/subscriptions`
| Method | Path | Purpose |
|---|---|---|
| POST | `/` | subscribe to a creator (debits wallet) |
| GET | `/` | caller's subscriptions |
| GET | `/:id` | one |
| POST | `/:id/cancel` | cancel; access runs to `expiresAt` |
| POST | `/:id/renew` | manual renew |

### Chat — `/api/chat`
REST for history and inbox; the socket carries live traffic.

| Method | Path | Purpose |
|---|---|---|
| GET | `/threads` | inbox, newest first, with unread counts |
| GET | `/threads/:id/messages` | paginated history (cursor, descending) |
| POST | `/threads` | open or fetch the thread with a creator |
| POST | `/threads/:id/read` | mark read |
| GET | `/sessions/:id` | one billed session's detail |

### Media — `/api/media`
| Method | Path | Purpose |
|---|---|---|
| POST | `/upload-url` | presigned PUT + pending Media row |
| POST | `/:id/confirm` | confirm the upload completed |
| GET | `/:id/view-url` | presigned GET, entitlement-checked, 404 if expired |

### Wallet & topup — `/api/wallet`
| Method | Path | Purpose |
|---|---|---|
| GET | `/` | balance + ledger (exists) |
| POST | `/topup/order` | create a topup order |
| POST | `/topup/webhook` | provider callback, idempotent |
| GET | `/topup/packages` | purchasable credit packs |

### Blocking — `/api/blocks`
`GET /` · `POST /` · `DELETE /:id`

### Admin — `/api/admin` (extends existing)
| Method | Path | Purpose |
|---|---|---|
| GET | `/creators/pending` | verification queue |
| POST | `/creators/:id/approve` · `/reject` | with reason |
| GET | `/content/pending` | content moderation queue |
| POST | `/content/:id/approve` · `/reject` | |
| GET | `/stats` | platform totals |

The static admin panel gains tabs for these queues.

---

## Socket protocol

Namespace `/`, same server and auth as Phase 2. New handlers in `src/realtime/chatHandlers.js` + `chatRegistry.js`; `callHandlers.js` is untouched apart from the billing extraction.

**Client → server**

| Event | Payload | Notes |
|---|---|---|
| `chat:session:start` | `{ creatorId }` | runs `accessService`; creates `ChatSession`; starts billing if rate > 0 |
| `chat:session:end` | `{ sessionId }` | either party |
| `chat:message:send` | `{ threadId, type, body?, mediaId?, clientMessageId }` | `clientMessageId` dedupes retries |
| `chat:message:read` | `{ threadId, upToMessageId }` | |
| `chat:typing` | `{ threadId, isTyping }` | not persisted |

**Server → client**

| Event | Payload |
|---|---|
| `chat:session:started` | `{ sessionId, threadId, ratePerMinute, startedAt }` |
| `chat:session:billing-tick` | `{ sessionId, minutesBilled, payerBalance }` |
| `chat:session:ended` | `{ sessionId, reason, minutesBilled }` |
| `chat:message:new` | the persisted message + `clientMessageId` echo |
| `chat:message:ack` | `{ clientMessageId, messageId, createdAt }` |
| `chat:message:read` | `{ threadId, upToMessageId, readerId }` |
| `chat:typing` | `{ threadId, userId, isTyping }` |
| `chat:error` | `{ code, message }` |

Error codes: `not_found`, `forbidden`, `blocked`, `subscription_required`, `insufficient_balance`, `creator_unavailable`, `session_inactive`, `invalid_payload`, `rate_limited`.

**Ordering rule:** the server persists a message *before* broadcasting it. A message the sender sees is a message that exists. The `ack` carries the server id and timestamp so the client can reconcile its optimistic row.

**Free chat:** when `chatPerMinute === 0`, no `ChatSession` is created and messaging is allowed directly (subject to `accessService`). No billing machinery runs — the same rule Phase 3 already applies to free calls.

**Idle timeout:** an active session with no message from either side for `CHAT_IDLE_TIMEOUT_MS` (default 3 min) ends with `endReason: "idle_timeout"`. Without this, a user who closes the app silently bleeds credits.

**Restart reconciliation:** `callReconciliationService` is generalized to also end `active` chat sessions with `server_restart` at boot.

---

## Environment variables

Added to `.env.example` in the same change, per the standing convention.

```
AWS_S3_BUCKET, AWS_S3_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
S3_PRESIGN_UPLOAD_EXPIRY_SECONDS=900
S3_PRESIGN_VIEW_EXPIRY_SECONDS=900
CHAT_MEDIA_TTL_HOURS=24
MAX_UPLOAD_BYTES_IMAGE=10485760
MAX_UPLOAD_BYTES_VIDEO=104857600
CHAT_BILLING_TICK_MS=60000
CHAT_IDLE_TIMEOUT_MS=180000
SUBSCRIPTION_PERIOD_DAYS=7
CONTENT_MAX_MEDIA_PER_POST=10
TOPUP_PROVIDER=dev
```

---

## Error handling

Reuses `AppError` and the global handler. Status codes: `400` validation · `401` unauthenticated · `402` insufficient balance *(distinct from 403 so clients can route straight to top-up)* · `403` forbidden / blocked / subscription required · `404` missing · `409` duplicate (already subscribed, already unlocked) · `413` upload too large · `429` rate limited.

---

## Testing

Every new service and route gets a suite; the existing 227 tests must stay green. S3 is mocked at the module boundary (`jest.unstable_mockModule`), exactly as msg91 is — **no test touches AWS**.

Coverage that matters most:

- `accessService` — the full truth table: every feature × open/subscribers_only × subscribed/not × blocked/not × sufficient/insufficient balance. This is the highest-value test file in the phase.
- `sessionBillingService` — extraction preserves behavior; all Phase 3 call-billing tests pass unchanged.
- Content entitlement — a non-entitled user never receives a media URL, for every visibility and unlock mode, expired timed unlocks included.
- Subscription — purchase debits and credits atomically; the partial unique index rejects a double active subscription; cancellation preserves access until expiry.
- Chat — session start honors access rules; billing ticks; insufficient balance force-ends; idle timeout fires; media messages resolve URLs; expired media 404s; blocked users cannot send.
- Media — presign validates kind/mime/size; unconfirmed uploads stay `pending`; chat attachments carry `expiresAt`.
- Idempotency — double unlock, double subscribe, replayed topup webhook, retried `clientMessageId`.

---

## Build order

Each step leaves the suite green and is committed separately.

1. `Media` model + `storageService` + upload endpoints (everything else needs media)
2. `ServiceProviderProfile` extension + migration + profile endpoints
3. `accessService` + its exhaustive test suite
4. `sessionBillingService` extraction; refactor `callHandlers.js`; prove Phase 3 tests still pass
5. `Subscription` + endpoints
6. `Content` + `ContentUnlock` + entitlement-aware endpoints
7. Discovery feed
8. `Block`
9. Chat models, REST, then socket handlers
10. Topup provider seam
11. Admin endpoints + panel tabs
12. Swagger review, `.env.example`, `infra/s3/lifecycle.json`
13. Frontend implementation guides

## Deliverables

- All of the above, tested and committed.
- `implementation-guide/creator-profiles.md`, `content-and-subscriptions.md`, `chat.md`, `media-uploads.md`
- Updates to `implementation-guide/README.md` and `calling.md` (calls now run access checks)
- `CLAUDE.md` architecture section refreshed
- `ROADMAP.md` ticked

## Risks

- **This is a large phase.** If the session runs short, steps 1–9 are the product; 10–13 can follow. Cut from the end, never the middle — an untested `accessService` is worse than no `accessService`.
- **The billing extraction touches working, money-moving code.** Do it early, with the existing tests as the safety net, and stop if they go red.
- **Push notifications remain unbuilt** (Roadmap Phase 6). Chat and calls will not reach a backgrounded phone until they exist. Nothing in this phase changes that, and it becomes the most user-visible gap the moment these APIs ship.
