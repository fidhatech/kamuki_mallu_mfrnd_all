# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository structure

Monorepo with two independent projects, each with its own dependency tree:

- `backend/` — Node.js/Express API (ES modules, MongoDB via Mongoose). Fully scaffolded.
- `frontend/` — not yet started (placeholder README only).
- `implementation-guide/` — hand-written docs for the frontend team on how to integrate with the backend API.

There is no root-level `package.json` or workspace tooling — treat `backend/` and `frontend/` as separate npm projects and `cd` into them before running any npm command.

## Commands (run from `backend/`)

- `npm install` — install dependencies
- `npm run dev` — start with nodemon (auto-restart)
- `npm start` — start with plain node
- `npm run lint` — ESLint over the whole backend
- `npm test` — Jest; run a single test file with `npm test -- path/to/file.test.js` or a single case with `npm test -- -t "test name"`

Before first run: copy `backend/.env.example` to `backend/.env` and set `MONGO_URI` (required — the app calls `process.exit(1)` on startup if it's missing).

## Backend architecture

Entry point is `backend/src/index.js`, which runs a linear async startup sequence: load `.env` → load AWS Secrets Manager secrets (production only) → print ASCII banner → build the Express app → connect to MongoDB → `app.listen`. If DB connection fails, the process exits — there is no "serve without DB" mode.

- **Routing**: `src/routes/index.js` is the single router mounted at `/api` in `index.js`. Each resource gets its own file under `src/routes/` (see `hello.route.js`) that is `router.use()`'d into the index router. Route files carry `@swagger` JSDoc comments directly above the route definition — this is how the OpenAPI spec is generated (see below), so new routes need this doc block to show up in `/api-docs`.
- **Controllers**: `src/controllers/` — plain `(req, res)` handler functions, imported into route files. No service/repository layer exists yet; DB access, when added, is expected to happen via Mongoose models under `src/models/` (directory exists, currently empty).
- **API docs**: `src/config/swagger.js` builds the OpenAPI spec with `swagger-jsdoc`, scanning `./src/routes/*.js` for `@swagger` comments. Served at `/api-docs` via `swagger-ui-express`.
- **Secrets**: `src/config/secrets.js` only runs when `NODE_ENV=production`. It pulls a JSON secret (`SECRET_NAME`, region `AWS_REGION`) from AWS Secrets Manager and merges each key into `process.env`, without overwriting keys already set. In non-production, this is a no-op and `.env` is the only source of config.
- **DB**: `src/config/database.js` connects Mongoose to `MONGO_URI` and logs connect/disconnect/reconnect events. There's no retry/backoff — a failed initial connection exits the process.
- **Logging**: `src/utils/appLogger.js` is the structured logger (used everywhere as `logger.info/warn/error(msg, TAG, err)`); `src/utils/asciiLogger.js` only prints the startup banner and isn't used for runtime logging.
- **Error handling**: a single global Express error-handling middleware in `index.js` catches everything, logs via `appLogger`, and only includes the stack trace in the JSON response when `NODE_ENV=development`.

## Conventions

- ES modules throughout (`"type": "module"` in `package.json`) — use `import`/`export`, not `require`.
- New endpoints follow the routes → controllers pattern already in place for `/api/hello`; don't put business logic directly in `index.js`.
