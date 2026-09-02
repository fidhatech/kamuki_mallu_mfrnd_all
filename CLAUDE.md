# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

Fidha is a paid audio/video calling platform: `user` accounts spend wallet credits to call `service_provider` accounts over WebRTC, billed per completed minute at the provider's rate. Despite the repo name there is no matching, swiping, chat, or profile-photo layer — the build is accounts → wallet → signaling → billing → OTP auth.

Credits are abstract integers, not currency. There is no payment provider; balances come from dev-only seeding.

## Repository structure

Monorepo of independent projects, each with its own dependency tree:

- `backend/` — Node.js/Express API (ES modules, MongoDB via Mongoose, Socket.IO). The whole product.
- `test-frontend/` — Next.js 16 "Switchboard" console that exercises every endpoint and socket event. Not the real client.
- `frontend/` — placeholder only; the real client hasn't been started.
- `implementation-guide/` — per-feature API contracts for the frontend team.
- `infra/coturn/` — self-hosted TURN/STUN (docker-compose + config).
- `.claude/docs/superpowers/` — design specs and implementation plans, one pair per phase.

There is no root-level `package.json` — `cd` into `backend/` or `test-frontend/` before running any npm command.

## Commands (run from `backend/`)

- `npm install` — install dependencies
- `npm run dev` — start with nodemon
- `npm start` — start with plain node
- `npm run lint` — ESLint (flat config in `eslint.config.mjs`)
- `npm test` — Jest; single file with `npm test -- path/to/file.test.js`, single case with `npm test -- -t "test name"`

Before first run: copy `backend/.env.example` to `backend/.env` and set `MONGO_URI` and `JWT_SECRET`. The app calls `process.exit(1)` if `MONGO_URI` is missing.

Two environment gotchas that produce silent or confusing failures:

- **Billing needs a Mongo replica set** (it uses transactions). On a standalone `mongod`, every billing tick throws, is caught and logged, and the call continues *unbilled*.
- **Sending an OTP needs msg91 credentials.** Without `MSG91_AUTH_KEY` + `MSG91_SMS_TEMPLATE_ID` the SMS channel reports itself unavailable and `/api/auth/otp/request` returns 400. Use a bypass number for local work.

`test-frontend/` runs on port 3001 (`npm run dev`) and points at `NEXT_PUBLIC_API_BASE_URL`.

## Backend architecture

`src/index.js` is a thin startup sequence: load `.env` → AWS secrets (production only) → banner → `createApp()` → `http.createServer` + `initRealtime` → connect Mongo → migrate indexes → bootstrap admin → reconcile stale calls → listen. Failure to connect exits the process; there is no "serve without DB" mode.

The Express app itself lives in `src/app.js` (`createApp()`), extracted so tests can mount it with supertest without a listener, a database, or the realtime server.

- **Routing**: `src/routes/index.js` is mounted at `/api`; each resource has its own router `use()`d into it. Route files carry `@swagger` JSDoc directly above each route — that's how `/api-docs` is generated, so a new endpoint needs the doc block to appear there. `seed.route.js` is mounted separately and only when `NODE_ENV !== "production"`.
- **Controllers** (`src/controllers/`) are thin `(req, res)` handlers. Business logic lives in `src/services/`. Express 5 forwards rejected async handlers to the global error handler automatically, so controllers `throw new AppError(status, message)` rather than handling errors inline.
- **Realtime** (`src/realtime/`): Socket.IO shares the HTTP server. `socketAuth.js` reuses the same `verifyToken` as REST; `presence.js` and `callRegistry.js` hold live state in process memory; `callHandlers.js` owns the call lifecycle and the billing interval.
- **Auth** (Phase 4): `user`/`service_provider` authenticate by phone + OTP and have **no password**; `admin` uses email + password and has **no phone**. `src/services/otp/` is a channel-adapter design — `otpService` orchestrates, `channels/*` are pluggable adapters, `providers/msg91.js` is the only module that knows the provider exists. Adding a channel means adding an adapter and a registry line.
- **Wallet**: `walletService.applyTransaction` is the *only* thing that mutates a balance, writing the `Wallet` and its `WalletTransaction` ledger row together. The debit path uses a conditional update so an overdraft is impossible at the database level.
- **Admin panel**: a single static page at `backend/public/admin/index.html`, served at `/admin`, driving the `/api/admin/*` JSON API with an admin JWT. No template engine, no build step, no CDN — keep it that way.
- **Secrets**: `src/config/secrets.js` only runs when `NODE_ENV=production`, merging an AWS Secrets Manager JSON into `process.env` without overwriting existing keys.
- **Logging**: `src/utils/appLogger.js` (`logger.info/warn/error(msg, TAG, err)`). The global error handler logs 5xx at error level with a stack and 4xx at warn without one — don't "fix" that back into logging every validation failure as an error.

## Conventions

- ES modules throughout (`"type": "module"`) — `import`/`export`, never `require`.
- New endpoints follow routes → controllers → services. Don't put business logic in `index.js` or in a controller.
- **Keep `.env.example` current.** Any new environment variable gets added there, with a comment explaining what breaks without it. (This supersedes a note in the Phase 2 spec claiming `.env.example` is off-limits.)
- Tests never hit the network: `providers/msg91.js` is mocked at the module boundary with `jest.unstable_mockModule`.
- Phase specs and plans live in `.claude/docs/superpowers/`. Their task checkboxes were never ticked, so don't read them as a status signal — the code and git history are authoritative.
