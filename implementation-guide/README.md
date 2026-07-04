# Frontend Implementation Guide — Fidha Dating App

Guide for the frontend team on integrating with the backend API. Backend is early-stage (scaffold only) — this doc will grow as real endpoints land.

## Base info

- Local dev base URL: `http://localhost:3000`
- API prefix: `/api` — all resource routes are mounted under this
- API docs (Swagger UI, live from code): `http://localhost:3000/api-docs`
- CORS: enabled for all origins in dev (`cors()` with no config) — no special headers needed to call it from a local frontend dev server

## Running the backend locally

From `backend/`:

```bash
npm install
cp .env.example .env   # set MONGO_URI at minimum
npm run dev
```

Server won't start without a reachable `MONGO_URI` — if you just need to hit endpoints and don't have Mongo running, ask backend for a shared dev DB or a local Mongo container.

## Current endpoints

| Method | Path         | Description                    |
|--------|--------------|---------------------------------|
| GET    | `/`          | Root health message             |
| GET    | `/api/hello` | Sample endpoint, returns `{ message: string }` |

Real domain endpoints (auth, profiles, matching, chat, etc.) don't exist yet. This table will be kept in sync with `/api-docs` as they're added — always cross-check `/api-docs` for the current live contract, since it's generated from the actual route code.

## Response shape conventions

- Success responses: JSON, 2xx status, shape depends on endpoint (no global envelope yet).
- Errors: JSON body `{ error: { message: string, stack?: string } }`, non-2xx status. `stack` is only present when the backend runs with `NODE_ENV=development` — never rely on it.

## What's not decided yet

These are open and will be documented here once settled — check with backend before assuming a shape:

- Auth strategy (JWT vs session) and how the frontend should attach credentials
- Pagination convention for list endpoints
- File/image upload flow (profile photos)
- Realtime transport for chat/matching (WebSocket vs polling)

## Workflow

- Backend route contracts are the source of truth via Swagger JSDoc comments in `backend/src/routes/*.js` — if `/api-docs` and this guide disagree, `/api-docs` wins and this file needs updating.
- Flag any endpoint you need that isn't listed here so it can get prioritized.
