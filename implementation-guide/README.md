# Frontend Implementation Guide — Fidha

Guide for the frontend team on integrating with the backend API.

Fidha is a paid creator platform. `user` accounts spend wallet credits on three independent things, each priced by the creator themselves:

- **calls** — audio and video over WebRTC, billed per completed minute
- **chat** — 1:1 messaging, billed per minute as a timed session, with attachments that expire after 24 hours
- **content** — posts that are public, subscriber-only, or sold individually

plus **weekly subscriptions** per creator, which are also what `subscribers_only` calls and chat check against.

Two apps consume this backend — a user app and a creator app. The backend for all of the above is built and tested.

## Where to read what

| Guide | Covers |
|---|---|
| **[auth-otp.md](auth-otp.md)** | **Start here.** Mobile-number login/signup by OTP, delivery channels and the WhatsApp fallback, bypass numbers, admin panel. Ends with a **Mobile app integration** section covering token storage, SMS autofill, error-to-copy mapping, and store-review accounts. |
| **[creator-profiles.md](creator-profiles.md)** | **Read second.** The creator's own console (profile, pricing, per-feature access rules, availability, verification, earnings, subscribers), the user app's discovery feed and profile screen, blocking — and **access verdicts**, which decide what every paid button in either app does. |
| [content-and-subscriptions.md](content-and-subscriptions.md) | Publishing posts, the three visibility modes, entitlement, paid unlocks (permanent and timed), weekly subscriptions, the home feed, wallet top-up. |
| [chat.md](chat.md) | 1:1 chat: REST inbox and history, the `chat:*` socket protocol, per-minute billed sessions, optimistic sending and reconciliation, reconnect and backfill, expiring attachments. |
| [media-uploads.md](media-uploads.md) | The one upload pipeline everything else uses: presigned direct-to-S3 PUT, confirm, view URLs, size and type limits, progress and retry, the 24-hour rule for chat media. |
| [calling.md](calling.md) | Socket.IO signaling, presence, the call lifecycle, TURN/STUN credentials. **Updated in Phase 5** — calls now run the same access check as chat and content. |
| [push-notifications.md](push-notifications.md) | FCM device registration, the eight data-only push types, how a backgrounded creator is rung and re-delivered the ring, deep links. |
| [billing.md](billing.md) | Per-minute wallet debit/credit during a call, live billing pushes, force-end on insufficient balance. Chat is billed by the same machinery. |
| [auth-and-wallet.md](auth-and-wallet.md) | Roles and RBAC, the wallet ledger, dev seeding. Its *auth flow* section is superseded by `auth-otp.md`, and its provider-rate section by `creator-profiles.md`. |

### If you are starting the user app

`auth-otp.md` → `creator-profiles.md` (discovery, profile, access verdicts) → `content-and-subscriptions.md` → `chat.md` → `calling.md`. `media-uploads.md` when you get to chat attachments.

### If you are starting the creator app

`auth-otp.md` → `creator-profiles.md` → `media-uploads.md` (photos and content need it; nothing gates going live on it) → `content-and-subscriptions.md` → `chat.md` → `calling.md`.

## Base info

- Local dev base URL: `http://localhost:3000`
- API prefix: `/api` — all resource routes are mounted under this
- API docs (Swagger UI, generated from route code): `http://localhost:3000/api-docs`
- Admin panel (static page): `http://localhost:3000/admin`
- Socket.IO shares the same origin and port as the REST API — there is no separate WS port
- CORS: open in dev (`cors()` with no config) — no special headers needed from a local dev server

## Running the backend locally

From `backend/`:

```bash
npm install
cp .env.example .env   # set MONGO_URI and JWT_SECRET at minimum
npm run dev
```

The server exits on startup if `MONGO_URI` is unset or unreachable — there is no "serve without DB" mode.

Three things worth knowing before you hit a confusing wall:

- **Per-minute billing needs a Mongo replica set**, because it uses transactions. Atlas is a replica set by default; a local `mongod` must be started with `--replSet` and initiated. On a standalone Mongo everything works *except* billing, which silently never charges (each tick logs an error and skips).
- **Sending a real OTP needs msg91 credentials** (`MSG91_AUTH_KEY`, `MSG91_SMS_TEMPLATE_ID`). Without them `/api/auth/otp/request` returns `400` because no channel is available. For local work, configure a **bypass number** instead — it accepts a fixed code with nothing sent. See `auth-otp.md`.
- **Media needs an S3 bucket** (`AWS_S3_BUCKET`, `AWS_S3_REGION`). Without one, every `/api/media/*` endpoint returns `503`, so there are no profile photos, content posts or chat attachments. Everything else still works — a creator is live and callable without a photo. See `infra/s3/README.md` for the bucket, CORS and lifecycle setup.

## Endpoints at a glance

Always cross-check `/api-docs` — it is generated from the route code and wins over this table.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/auth/otp/channels` | — | Which OTP delivery channels are live |
| POST | `/api/auth/otp/request` | — | Start a login/signup challenge |
| POST | `/api/auth/otp/resend` | — | Re-send the same code, optionally on another channel |
| POST | `/api/auth/otp/verify` | — | Exchange a code for a session or a signup token |
| POST | `/api/auth/signup/complete` | signup token | Finish registration for a verified number |
| POST | `/api/auth/login` | — | **Admin only** email + password login |
| GET | `/api/auth/me` | any | The current account |
| GET | `/api/creators` | any | Discovery feed — filters, sorts, cursor pagination |
| GET | `/api/creators/{id}` | any | Public profile **plus an access verdict per feature** |
| GET | `/api/creators/{id}/content` | any | That creator's posts, each with your entitlement |
| GET/PATCH | `/api/provider/me` | creator | Own profile |
| PATCH | `/api/provider/me/access` · `/availability` | creator | The creator's own terms (prices are admin-set) |
| POST | `/api/provider/me/verification` | creator | Submit a voice sample for review |
| GET | `/api/provider/me/earnings` · `/subscribers` | creator | Earnings summary and subscriber list |
| POST | `/api/media/upload-url` · `/{id}/confirm` · GET `/{id}/view-url` | any | The upload pipeline |
| POST/GET | `/api/content` · `/api/content/feed` · `/{id}` · `/{id}/unlock` | mixed | Posts, home feed, paid unlocks |
| POST/GET | `/api/subscriptions` · `/{id}/cancel` · `/{id}/renew` | user | Weekly subscriptions |
| GET/POST | `/api/chat/threads` · `/{id}/messages` · `/{id}/read` | any | Chat inbox and history |
| GET/POST/DELETE | `/api/blocks` | any | Blocking, symmetric and immediate |
| GET | `/api/wallet` | user/creator | Balance plus recent ledger entries |
| GET/POST | `/api/wallet/topup/packages` · `/order` · `/orders` | user | Credit packs (**no real gateway yet**) |
| GET | `/api/turn-credentials` | any | Ephemeral TURN/STUN config for WebRTC |
| GET | `/api/providers` | any | Legacy directory, superseded by `/api/creators` |
| GET/POST/PATCH/DELETE | `/api/admin/bypass-numbers` | admin | Manage bypass numbers |
| GET/POST | `/api/admin/creators` · `/{id}/suspend` · `/restore` | admin | List creators, suspend or restore one |
| GET/PATCH | `/api/admin/pricing` · PATCH `/api/admin/creators/{id}/pricing` | admin | Platform prices and commission, and per-creator overrides |
| GET/POST | `/api/admin/content` · `/{id}/takedown` · `/restore` | admin | List posts, take one down or restore it |
| GET | `/api/admin/stats` · `/api/admin/audit-logs` | admin | Platform totals, audit trail |
| POST | `/api/seed/user` · `/api/seed/topup` | — | **Dev only** — not mounted when `NODE_ENV=production` |

Socket events for calls (`call:initiate`, `call:ring`, `call:accept`, offer/answer/ICE relay, `call:billing-tick`, …) are in `calling.md` and `billing.md`. Socket events for chat (`chat:session:start`, `chat:message:send`, `chat:message:ack`, `chat:session:billing-tick`, …) are in `chat.md`. **Both share one socket connection** — connect once and register both sets of handlers.

## Conventions

- **Auth**: JWT bearer token. `Authorization: Bearer <token>` for REST; `io(url, { auth: { token } })` for the socket — not a header.
- **Identity**: `user` and `service_provider` are identified by `phone` and have no password. `admin` is identified by `email` + password and has no phone. `user.email` may be `null`.
- **Success**: JSON, 2xx, shape per endpoint — there is no global envelope.
- **Errors**: `{ "error": { "message": string, "stack"?: string } }` with a non-2xx status. `stack` appears only when the backend runs with `NODE_ENV=development` — never rely on it.
- **Money**: wallet balances are abstract integer credits, not currency. Prices are **whole credits** — a fractional price is rejected. `402` is used only ever for "not enough credits", distinct from `403`, so a client can route straight to top-up on the status alone.
- **Pagination**: every list endpoint is **cursor-paginated** (`?cursor=&limit=`). There is no `page` or `offset` anywhere. Cursors are opaque; send back what you were given, and `nextCursor: null` means the end.
- **Media**: bytes never pass through the API. Uploads are presigned direct-to-S3 PUTs and downloads are presigned GETs, both short-lived. Never cache a presigned URL — cache the `mediaId`.
- **Access**: whether a user may call, chat with, or see a creator's content is answered by the server as a structured verdict (`allowed`, `reason`, `requires`, `rate`). Don't recompute it in the app.
- **Moderation is reactive.** Creators are live from signup and posts publish on creation. `creator_unavailable` on a verdict, or a `404` on a post, means an admin took it down — not that it is awaiting approval.

## Not built yet — don't design around these

- **Push notifications** (Roadmap Phase 6). A backgrounded socket is a dead socket, so **neither an incoming call nor a chat message reaches a phone whose app isn't in the foreground.** This is the largest remaining gap and nothing in the app can work around it.
- **A real payment gateway** (Phase 7). Top-up has the full order/webhook shape behind a provider seam, but the only provider is `dev`, which moves no money and is disabled when the backend runs in production.
- **Creator payouts and KYC** (Phase 8). Earnings accumulate in the ledger; there is no withdrawal.
- **Voice chat rooms** (Phase 10) and the **AI companion** (Phase 11).
- **Pre-publication moderation** (Phase 12). Everything a creator publishes is **live immediately** — creators from signup, posts on creation. An admin can take a creator or a post *down* after the fact, and put it back, but nothing waits for review. User reporting does not exist either. The `pending` states are still in every enum, so a real review queue can be switched on later without a migration.
- **Horizontal scaling.** Presence, the call registry and the chat session registry are in-process memory. A second backend instance breaks calling and chat.

## Workflow

- Route contracts are the source of truth via `@swagger` JSDoc in `backend/src/routes/*.js`. If `/api-docs` and these guides disagree, `/api-docs` wins and the guide needs updating.
- Flag any endpoint you need that isn't here so it can get prioritized.
