# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

Fidha is a paid creator platform. `user` accounts spend wallet credits on three independent streams, priced by **admins only** (platform-wide in `PlatformPricing`, overridable per creator; content posts are the exception, priced per item by the creator), with a platform commission per stream taken from each charge: **calls** (WebRTC, per minute), **chat** (per minute, as a timed session), and **content** (public, subscriber-only, or sold per item) — plus **weekly subscriptions**, which are also what gates `subscribers_only` calls and chat. Despite the repo name there is no matching or swiping layer.

The build is accounts → wallet → signaling → billing → OTP auth → creator platform.

Credits are abstract integers, not currency. Top-up exists as a provider seam with a dev-only adapter behind it that moves no money and refuses to run in production; balances otherwise come from dev-only seeding.

## Repository structure

Monorepo of independent projects, each with its own dependency tree:

- `backend/` — Node.js/Express API (ES modules, MongoDB via Mongoose, Socket.IO). The whole product.
- `test-frontend/` — Next.js 16 "Switchboard" console that exercises every endpoint and socket event. Not the real client.
- `admin-console/` — Next.js 16 admin console (shadcn/ui): creator management, pricing/
  access/availability overrides, content moderation, bypass numbers, audit log. The real
  admin tool going forward; `backend/public/admin/index.html` stays as the always-reachable
  static fallback.
- `frontend/` — placeholder only; the real client hasn't been started.
- `implementation-guide/` — per-feature API contracts for the frontend team.
- `infra/coturn/` — self-hosted TURN/STUN (docker-compose + config).
- `infra/s3/` — media bucket lifecycle, CORS and setup notes.
- `.claude/docs/superpowers/` — design specs and implementation plans, one pair per phase.

There is no root-level `package.json` — `cd` into `backend/` or `test-frontend/` before running any npm command.

## Commands (run from `backend/`)

- `npm install` — install dependencies
- `npm run dev` — start with nodemon
- `npm start` — start with plain node
- `npm run lint` — ESLint (flat config in `eslint.config.mjs`)
- `npm test` — Jest; single file with `npm test -- path/to/file.test.js`, single case with `npm test -- -t "test name"`

Before first run: copy `backend/.env.example` to `backend/.env` and set `MONGO_URI` and `JWT_SECRET`. The app calls `process.exit(1)` if `MONGO_URI` is missing.

Four environment gotchas that produce silent or confusing failures:

- **Billing needs a Mongo replica set** (it uses transactions). On a standalone `mongod`, every billing tick throws, is caught and logged, and the call or chat session continues *unbilled*. The same applies to subscription purchase and content unlock, which also run in transactions.
- **Sending an OTP needs msg91 credentials.** Without `MSG91_AUTH_KEY` + `MSG91_SMS_TEMPLATE_ID` the SMS channel reports itself unavailable and `/api/auth/otp/request` returns 400. Use a bypass number for local work.
- **Push needs Firebase credentials.** Without `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` every push is a logged-once no-op. Calls and chat still work socket-to-socket, but a backgrounded creator can't be rung. The Flutter app additionally needs `frontend/android/app/google-services.json` (gitignored; the Gradle plugin is applied only when it exists).
- **Media needs an S3 bucket.** Without `AWS_S3_BUCKET` + `AWS_S3_REGION` every `/api/media/*` endpoint returns 503, which blocks creator verification and therefore blocks any creator from going live.

`test-frontend/` runs on port 3001 (`npm run dev`) and points at `NEXT_PUBLIC_API_BASE_URL`.

## Backend architecture

`src/index.js` is a thin startup sequence: load `.env` → AWS secrets (production only) → banner → `createApp()` → `http.createServer` + `initRealtime` → connect Mongo → migrate indexes → migrate creator pricing → bootstrap admin → reconcile stale calls and chat sessions → listen. Failure to connect exits the process; there is no "serve without DB" mode.

The Express app itself lives in `src/app.js` (`createApp()`), extracted so tests can mount it with supertest without a listener, a database, or the realtime server.

- **Routing**: `src/routes/index.js` is mounted at `/api`; each resource has its own router `use()`d into it. Route files carry `@swagger` JSDoc directly above each route — that's how `/api-docs` is generated, so a new endpoint needs the doc block to appear there. `seed.route.js` is mounted separately and only when `NODE_ENV !== "production"`.
- **Controllers** (`src/controllers/`) are thin `(req, res)` handlers. Business logic lives in `src/services/`. Express 5 forwards rejected async handlers to the global error handler automatically, so controllers `throw new AppError(status, message)` rather than handling errors inline.
- **Realtime** (`src/realtime/`): Socket.IO shares the HTTP server, and one connection carries both calls and chat. `socketAuth.js` reuses the same `verifyToken` as REST; `presence.js`, `callRegistry.js` and `chatRegistry.js` hold live state in process memory; `callHandlers.js` and `chatHandlers.js` own their lifecycles and both drive `sessionBillingService`.
- **Auth** (Phase 4): `user`/`service_provider` authenticate by phone + OTP and have **no password**; `admin` uses email + password and has **no phone**. Google and Apple sign-in (`POST /api/auth/google` / `/apple`, a Firebase ID token verified in `push/providers/firebase.js`) are the other ways in: each creates a phoneless account keyed on `googleId` / `appleId`, never matched on email, and finishes through the same `/signup/complete`. Deleting an Apple account must also revoke its Apple tokens (the app does it). `src/services/otp/` is a channel-adapter design — `otpService` orchestrates, `channels/*` are pluggable adapters, `providers/msg91.js` is the only module that knows the provider exists. Adding a channel means adding an adapter and a registry line.
- **Access control (Phase 5)**: `accessService.canAccess({userId, creatorId, feature})` is the single answer to "can this user do this paid thing with this creator right now". It returns a structured verdict (`allowed`, `reason`, `requires`, `rate`, `subscription`), never a boolean, because the client needs the reason to render the right call to action. **Evaluation order is load-bearing and the first failure wins**: creator not suspended → not blocked → accepting this feature → subscription if gated → wallet covers one minute. A blocked user must never be told to top up. Every call site — REST and socket, including `call:initiate` — asks it rather than re-deriving the rules; a fourth billable feature means a case here, not an audit. Its truth table in `tests/accessService.test.js` is the highest-value test file in the repo.
- **Moderation is REACTIVE, not a gate.** Creators are live from signup (`verification.state` defaults to `approved`), posts publish on creation, and uploaded media is viewable at once. An admin can *suspend* a creator or *take down* a post — both set the state to `rejected`, which hides them everywhere because accessService and the content queries read the same field — and can restore either. `pending` / `unverified` stay in every enum so a real pre-publication queue can be switched on later without a migration; nothing writes them today. **A suspension hides the media attached to what was suspended**, which is what makes the takedown actually take effect on photos.
- **Pricing & commission**: `platformPricingService` is the only writer. Each profile's `pricing.*` / `commission.*` is the EFFECTIVE value (`*Override` if set, else platform), denormalised so discovery can still sort/filter on price; a platform change is one `updateMany` per field over non-overridden creators, and startup re-syncs. An unpriced (null) feature is **unavailable, never free** — free is an explicit 0. `splitCharge` rounds the platform's share up; calls and chat snapshot `commissionPctSnapshot` at start.
- **Billing blocks**: a timed price buys one block of `billingBlockSeconds` (admin-set per stream, overridable per creator, default 60 — the `*PerMinute` / `minutesBilled` names predate blocks and now mean per block / blocks billed). Each block is **prepaid as it starts**. `BILLING_TICK_MS` / `CHAT_BILLING_TICK_MS` shorten blocks for tests and are ignored in production. Subscriptions work the same way: `subscriptionPeriodDays` (admin-set, overridable per creator, default 7; `subscriptionWeekly` now means per period) is snapshotted onto each purchase as `periodDays`. `SUBSCRIPTION_PERIOD_DAYS` is no longer read.
- **Creators never see what users pay.** Every creator-facing surface carries only their net: `earningRates` on their own profile, `earnPerBlock` / `earnedSoFar` on their socket events, `creditsEarned` in call history, `creatorCredits` on subscribers, and no prices in discovery (price sort/filter refused). Adding a creator-facing field that carries a user price is a bug.
- **Coin values are two separate settings.** What users pay is `TopupCatalog.purchaseRate` — a ratio, "₹amount buys N coins" (`{ amountMinor, credits }`; `PATCH /api/admin/coins`, the console's Pricing page), because bulk rates like ₹100 = 1200 coins aren't whole paise per coin — and it prices every top-up pack that has no price of its own, rounded to the paisa; a pack can carry its own `amountMinor` for a deal like ₹199 = 3600 coins (`customPrice: true`). A legacy per-coin `purchaseValueMinor` reads as `{ it, 1 }`. What creators are paid on withdrawal is `PayoutPolicy.payoutRate` — also a ratio, "N coins = ₹X" (`{ credits, amountMinor }`; `PATCH /api/admin/payout-policy`, the Payouts page), rounded to the paisa, less `feePercent` of the withdrawal's value (a percent, up to two decimals). The legacy per-coin `creditToMinor` reads as `{ 1, it }` and is still returned, rounded, for older app builds. The gap between the two rates is the platform's margin; until an admin sets a purchase rate, coins cost what they pay out.
- **Bonus coins** (`bonusService`): a welcome bonus per role (`BonusSettings`, 0 = off) credited in `provisionUser` and returned as `welcomeBonus` from signup; admin grants to picked accounts, a whole role, or a segment (joined within N days / never topped up / no spend within N days); and admin removals with a required reason, never below zero. Ledger types `signup_bonus` / `admin_grant` / `admin_deduct` carry the message in `note`. Every grant is a `CoinGrant` whose id is the `reference` on each row it writes, so a bulk grant runs in the background, is marked `interrupted` on restart, and resumes without paying anyone twice. Creator recipients can withdraw bonus coins as money.
- **Billing**: `sessionBillingService` runs the per-minute loop for *any* timed session, call or chat — debit and credit in one transaction, force-end on 422, never a partial minute, no machinery at all when the rate is 0. Both realtime handlers drive it and each persists its own `minutesBilled`. A non-422 tick failure is logged and the session continues unbilled, deliberately: ending a live call on a transient blip is worse.
- **Wallet**: `walletService.applyTransaction` is the *only* thing that mutates a balance, writing the `Wallet` and its `WalletTransaction` ledger row together. The debit path uses a conditional update so an overdraft is impossible at the database level. Every feature's money moves through it, with a matching `*_debit` / `*_credit` pair per stream.
- **Media**: `services/storage/providers/s3.js` is the only module that imports the AWS SDK (the msg91 pattern), which is what lets tests mock S3 at the module boundary. `storageService` owns per-kind mime allowlists, size caps and the `pending → uploaded` lifecycle. **Bytes never transit Node** — presigned PUT and GET only. Chat attachments go under the `chat/` prefix with a 24h `expiresAt`; the API stops serving them exactly on time, and a Mongo TTL index plus the S3 lifecycle rule in `infra/s3/` clean up behind it.
- **Content and subscriptions**: `contentService.canView` answers entitlement *per item* (public / subscriber / unlocked), which is why it sits beside `accessService` rather than inside it. A non-entitled viewer never receives a media URL. Prices are snapshotted at purchase everywhere — a later price change never reprices a past sale. Subscription expiry is evaluated on read (`expiresAt > now`), never by waiting for a sweeper; the partial unique index on `{userId, creatorId}` where `status: "active"` is the real guard against a double subscribe, and lapsed rows are relabelled on the purchase path so that index never becomes a trap.
- **Push (FCM)**: `services/push/providers/firebase.js` is the only module that imports `firebase-admin` (the msg91/s3 pattern). `pushService` owns devices (unique token, moves between accounts), pruning of dead tokens, the `PushLog` (30-day TTL, admin-visible) and one `notify*` trigger per type. **Every trigger is fire-and-forget** — its promise never rejects and it is never awaited on a hot path, so a push failure can't break a call, message, subscribe, publish or payout. Pushes are data-only; the app draws them. `call:initiate` rings an offline creator who has a device, and a socket that connects mid-ring is re-sent `call:ring`. The hourly subscription sweep in `index.js` is the backend's only platform-wide timer.
- **Online means reachable, and unanswered calls switch a creator off.** Discovery lists a creator who has a live socket OR has a switch on and a device a push can wake (`pushService.wakeableUserIds` / `canWake`), so a killed app still counts. `missedCallService` is the counterweight: each missed, declined or phone-dropped ring bumps `availability.missedCallStreak`, and at 3 in a row every switch goes off (`availability:changed` socket event + `availability_off` push). Answering, or any availability PATCH, resets it.
- **Pagination**: `utils/cursor.js`. Keyset pagination on every list endpoint, never offset — these lists are written to constantly, and an offset page duplicates and skips rows as the user scrolls.
- **Admin panel**: a single static page at `backend/public/admin/index.html`, served at `/admin`, driving the `/api/admin/*` JSON API with an admin JWT. Three tabs: takedowns (creators + content, with suspend/restore and takedown/restore), bypass numbers, platform stats. No template engine, no build step, no CDN — keep it that way.
- **Ad download link**: `GET /download` (member app) and `/download/host` (creator app), outside `/api`, is the one URL that goes into Meta/Instagram ads. `appLinkService` 302s Android to the Play listing and iOS to the App Store listing (the store shows "Open" when installed), forwarding `utm_*` as the Play referrer / App Store `ct`; crawlers, desktops and any platform whose store isn't configured get a 200 landing page instead. Targets come only from env (`ANDROID_PACKAGE_NAME`, `IOS_APP_STORE_ID`, `HOST_*`), never from the request, and responses are `no-store` + `Vary: User-Agent`.
- **Secrets**: `src/config/secrets.js` only runs when `NODE_ENV=production`, merging an AWS Secrets Manager JSON into `process.env` without overwriting existing keys.
- **Logging**: `src/utils/appLogger.js` (`logger.info/warn/error(msg, TAG, err)`). The global error handler logs 5xx at error level with a stack and 4xx at warn without one — don't "fix" that back into logging every validation failure as an error.

## Conventions

- ES modules throughout (`"type": "module"`) — `import`/`export`, never `require`.
- New endpoints follow routes → controllers → services. Don't put business logic in `index.js` or in a controller.
- **Keep `.env.example` current.** Any new environment variable gets added there, with a comment explaining what breaks without it. (This supersedes a note in the Phase 2 spec claiming `.env.example` is off-limits.)
- Tests never hit the network: `providers/msg91.js` and `storage/providers/s3.js` are mocked at the module boundary with `jest.unstable_mockModule`. Anything that moves money needs the replica-set helper (`tests/helpers/testDbReplSet.js`), because it runs in a transaction.
- `jest.config.mjs` caps `maxWorkers` at 50%. Each DB suite spins up its own `mongodb-memory-server`; at full parallelism they raced for ports (`Port "34155" already in use`) and starved the interval-driven billing suite. Halving the workers made the suite deterministic *and* faster.
- **Cursor pagination on every list endpoint. Never offset.**
- Prices and credits are integers. `applyTransaction` rejects a fractional amount, so a fractional rate fails at every billing tick rather than at save time — validate at the API boundary.
- Phase specs and plans live in `.claude/docs/superpowers/`. Their task checkboxes were never ticked, so don't read them as a status signal — the code and git history are authoritative.
