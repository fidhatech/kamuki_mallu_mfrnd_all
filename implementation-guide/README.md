# Frontend Implementation Guide — Fidha

Guide for the frontend team on integrating with the backend API.

Fidha is a paid audio/video calling platform: `user` accounts spend wallet credits to call `service_provider` accounts over WebRTC, billed per completed minute. The backend for all of that is built and tested.

## Where to read what

| Guide | Covers |
|---|---|
| **[auth-otp.md](auth-otp.md)** | **Start here.** Mobile-number login/signup by OTP, delivery channels and the WhatsApp fallback, bypass numbers, admin panel. Ends with a **Mobile app integration** section covering token storage, SMS autofill, error-to-copy mapping, and store-review accounts. |
| [auth-and-wallet.md](auth-and-wallet.md) | Roles and RBAC, the wallet ledger, provider rates, dev seeding. Its *auth flow* section is superseded by `auth-otp.md`. |
| [calling.md](calling.md) | Socket.IO signaling, presence, the call lifecycle, provider directory, TURN/STUN credentials. |
| [billing.md](billing.md) | Per-minute wallet debit/credit during a call, live billing pushes, force-end on insufficient balance. |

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

Two things worth knowing before you hit a confusing wall:

- **Per-minute billing needs a Mongo replica set**, because it uses transactions. Atlas is a replica set by default; a local `mongod` must be started with `--replSet` and initiated. On a standalone Mongo everything works *except* billing, which silently never charges (each tick logs an error and skips).
- **Sending a real OTP needs msg91 credentials** (`MSG91_AUTH_KEY`, `MSG91_SMS_TEMPLATE_ID`). Without them `/api/auth/otp/request` returns `400` because no channel is available. For local work, configure a **bypass number** instead — it accepts a fixed code with nothing sent. See `auth-otp.md`.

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
| GET | `/api/providers` | any | Provider directory with live online status |
| PATCH | `/api/provider/rate` | provider | Set own per-minute audio/video rates |
| GET | `/api/wallet` | user/provider | Balance plus recent ledger entries |
| GET | `/api/turn-credentials` | any | Ephemeral TURN/STUN config for WebRTC |
| GET/POST/PATCH/DELETE | `/api/admin/bypass-numbers` | admin | Manage bypass numbers |
| GET | `/api/admin/audit-logs` | admin | Bypass sign-ins and admin actions |
| POST | `/api/seed/user` · `/api/seed/topup` | — | **Dev only** — not mounted when `NODE_ENV=production` |

Socket events (`call:initiate`, `call:ring`, `call:accept`, offer/answer/ICE relay, `call:billing-tick`, …) are documented in `calling.md` and `billing.md`.

## Conventions

- **Auth**: JWT bearer token. `Authorization: Bearer <token>` for REST; `io(url, { auth: { token } })` for the socket — not a header.
- **Identity**: `user` and `service_provider` are identified by `phone` and have no password. `admin` is identified by `email` + password and has no phone. `user.email` may be `null`.
- **Success**: JSON, 2xx, shape per endpoint — there is no global envelope.
- **Errors**: `{ "error": { "message": string, "stack"?: string } }` with a non-2xx status. `stack` appears only when the backend runs with `NODE_ENV=development` — never rely on it.
- **Money**: wallet balances are abstract integer credits, not currency. There is no top-up or withdrawal flow yet; balances come from dev seeding only.

## Workflow

- Route contracts are the source of truth via `@swagger` JSDoc in `backend/src/routes/*.js`. If `/api-docs` and these guides disagree, `/api-docs` wins and the guide needs updating.
- Flag any endpoint you need that isn't here so it can get prioritized.
