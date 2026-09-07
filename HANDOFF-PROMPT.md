# Handoff — current state and what comes next

Last updated: 2026-09-07.

Phase 5 (creator platform) shipped, the test console was brought up to cover it, and
moderation was then flipped from a pre-publication gate to **reactive admin takedown** by
product decision.

---

## ⚠️ Read this first: the one open item

The moderation flip is **code-complete and unit-tested, but not verified against a live
server.** The session ended before the end-to-end re-run.

| | State |
|---|---|
| Backend code, admin panel, test console, all docs | Updated for reactive takedown |
| `npm run lint` (backend + console) | Clean |
| `npm test` | **589 passing, 35 suites** — verified stable across 6 consecutive runs |
| `npx tsc --noEmit` + `npm run build` (console) | Clean |
| Committed and pushed to `main` | Yes |
| **Live end-to-end re-run** | **NOT DONE** — this is the one open item |

### The one thing to do first

**Re-run the live end-to-end check.** The unit suite covers the flip, but the last verified
*live* run was against the old default-deny behaviour, so it is now out of date. The
procedure that worked:

```bash
# 1. a replica-set Mongo (billing, subscriptions and unlocks all use transactions)
cd backend
cat > .mongo-boot.mjs <<'EOF'
import { MongoMemoryReplSet } from "mongodb-memory-server";
const rs = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
console.log("URI=" + rs.getUri());
setInterval(() => {}, 1 << 30);
EOF
node .mongo-boot.mjs &        # prints the URI; put it in .env as MONGO_URI

# 2. the API
npm run dev

# 3. drive it — test-frontend/README.md has the three-tab script
```

What needs re-checking specifically, because the expected results **inverted**:

- A freshly seeded creator is **discoverable immediately**, with no approval step.
- A new post is **live immediately** (`moderationState: "approved"`, `publishedAt` set).
- An uploaded profile photo is **publicly viewable at once**.
- `POST /api/provider/me/verification` records a sample and leaves `verification.state` alone.
- Admin `suspend` removes a creator from discovery **and** closes calls and chat, and hides
  their photo.
- Admin `takedown` makes a post 404 for users and stops its media resolving; `restore`
  issues a **new** `publishedAt`.

**Clean up afterwards** — kill the mongo process and delete `backend/.mongo-boot.mjs` plus
any scratch `.mjs` smoke scripts.

---

## Where the project is

| | Phase | State |
|---|---|---|
| ✅ | 1 — Accounts, roles, wallet + ledger | Shipped |
| ✅ | 2 — WebRTC calling, signaling, TURN | Shipped |
| ✅ | 3 — Per-minute call billing | Shipped |
| ✅ | 4 — Mobile OTP auth, bypass numbers, admin panel | Shipped |
| ✅ | 5 — **Creator platform** | Shipped — profiles, media, content, subscriptions, chat, discovery, blocking, top-up seam, reactive takedown |
| ⬜ | 6 — Push notifications | **Next, and the biggest gap** |
| ⬜ | 7 — Real payments | Provider seam exists; no gateway |
| ⬜ | 8 — Payouts & KYC | Not started |
| ⬜ | 10 — Voice rooms · 11 — AI companion · 12 — Moderation queue | Not started |

`ROADMAP.md` is authoritative and ticked. Phase 9 (subscriptions + exclusive content) shipped
early, inside Phase 5.

The test console (`test-frontend/`) exercises every feature by hand — three tabs: creator,
user, admin.

---

## Read these first, in this order

1. `CLAUDE.md` — architecture, conventions, and the environment gotchas that cause silent
   failures.
2. `ROADMAP.md` — what is done, what is next, and the open technical debt.
3. `.claude/docs/superpowers/specs/2026-09-05-creator-platform-design.md` — the Phase 5
   design. Still the best explanation of *why* the system is shaped this way, **except for
   moderation**, which the spec describes as a pre-publication gate. That part is
   superseded; see the next section.
4. `implementation-guide/README.md` — the frontend contract, with per-app reading orders.

### The five load-bearing ideas

- **`accessService` answers every "can they?" question.** One verdict — `allowed`, `reason`,
  `requires`, `rate` — for calls, chat and content, on both REST and socket paths. The
  evaluation order is a product rule, not an implementation detail: a blocked user is never
  told to top up. Adding a fourth billable feature means adding a case there, not auditing
  the codebase. Its truth table (`tests/accessService.test.js`) is the most valuable test
  file in the repo.
- **`sessionBillingService` bills every timed session.** Calls and chat drive the same loop:
  debit and credit in one transaction, force-end on 422, never a partial minute, no
  machinery at all when the rate is 0.
- **Bytes never transit Node.** Presigned S3 PUT and GET only. `storage/providers/s3.js` is
  the only module that imports the AWS SDK, which is what lets every test mock it.
- **Cursor pagination everywhere, never offset.**
- **Moderation is reactive.** Creators are live from signup, posts publish on creation, media
  is viewable at once. An admin *suspends* a creator or *takes down* a post — both set
  `rejected`, which hides them everywhere because accessService and the content queries read
  the same field — and can restore either.

---

## The moderation model, in detail

The newest decision, and the one most likely to trip up a fresh session, because the Phase 5
spec says the opposite.

**Default-allow.** Three schema defaults carry it:

| Field | Default |
|---|---|
| `Media.moderationState` | `approved` (chat attachments: `not_required`) |
| `Content.moderationState` / `publishedAt` | `approved` / `Date.now` |
| `ServiceProviderProfile.verification.state` | `approved` |

`pending` and `unverified` remain in every enum so a real review queue can be switched on
later **without a migration**. Nothing writes them today.

**Admin endpoints** (all under `/api/admin`, admin JWT):

| Method | Path | Effect |
|---|---|---|
| GET | `/creators?state=` | List creators; each row carries `live` |
| POST | `/creators/:id/suspend` | Body `{reason}` — required. Hides them everywhere, and hides their media |
| POST | `/creators/:id/restore` | Back to live, un-hides the media |
| GET | `/content?state=` | List posts; each row carries `live` |
| POST | `/content/:id/takedown` | Body `{reason}` — required. 404s for users, media stops resolving |
| POST | `/content/:id/restore` | New `publishedAt`, so it returns to the top of the feed |
| GET | `/stats` | `liveCreators`, `suspendedCreators`, `content.takenDown`, … |

Two details worth not re-deriving:

- **A suspension or takedown also flips the attached media to `rejected`.** Without that,
  hiding a creator would leave their photos publicly resolvable. Restoring flips them back.
- **Restore issues a *new* `publishedAt`**, deliberately — putting a post back at its
  original timestamp buries it in history where nobody would see it again.

**The trade-off, stated plainly:** unreviewed photos and videos from strangers are publicly
visible the moment they upload. That was accepted knowingly, on the grounds that an
unstaffed review queue means an empty app. The mitigation is admin takedown after the fact,
which needs someone actually watching.

### If pre-publication review is ever wanted

Flip the three defaults back to `pending`, and add an approve path alongside the takedown
one. The list endpoints already accept `?state=pending`. The tests that assert default-allow
are explicit about it, so they are easy to find and invert.

---

## Auth and security — audited 2026-09-07

Every route is covered. `requireAuth` is applied either router-wide (`router.use`) or per
route, and role gates use `requireRole`.

| Router | Protection |
|---|---|
| `/api/admin/*` | `requireAuth` + `requireRole("admin")`, router-wide |
| `/api/provider/*` | `requireAuth` + `requireRole("service_provider")`, router-wide |
| `/api/subscriptions/*` | `requireAuth` + `requireRole("user")`, router-wide |
| `/api/chat/*`, `/api/content/*`, `/api/creators/*`, `/api/blocks/*` | `requireAuth` router-wide, plus per-route role gates where they matter |
| `/api/media/*`, `/api/wallet`, `/api/providers`, `/api/turn-credentials`, `/api/auth/me` | `requireAuth` per route |

**Deliberately unauthenticated, and why:**

1. `/api/auth/otp/*`, `/api/auth/signup/complete`, `/api/auth/login` — you cannot
   authenticate before authenticating. `signup/complete` is gated by a short-lived,
   single-purpose signup token, and `verifyToken` **rejects** any token carrying `purpose`,
   so a signup token can never be used as a session token.
2. `/api/wallet/topup/webhook` — the caller is the payment provider. Declared *before*
   `router.use(requireAuth)`. Authenticity is the provider adapter's job (signature
   verification); the only adapter today is `dev`, which refuses to run when
   `NODE_ENV=production`.
3. `/api/seed/*` — dev-only; the router is not mounted at all when `NODE_ENV=production`.
4. `/api/hello` — trivial demo endpoint.

**Object-level authorization** is handled per resource, not just at the middleware: another
user's subscription, thread, chat session or post returns `404` (its existence is not their
business), and someone else's media returns `403`. There are tests for each of those
cross-account paths.

**Sockets** use the same `verifyToken` via `realtime/socketAuth.js`, and `chat:message:send`
re-runs the full access check on **every message** — a block or a lapsed subscription stops
the next message, not the next session.

### Genuine gaps — not yet addressed

- **No rate limiting outside OTP.** Only `/api/auth/otp/*` is throttled
  (`OTP_MAX_PER_PHONE_PER_HOUR`). Login, unlock, subscribe and every socket event are
  unthrottled. Worth `express-rate-limit` before real users.
- **CORS is wide open.** `app.use(cors())` with no config, so any origin. Fine for dev; lock
  to known origins before production.
- **No security headers.** No `helmet`, so no HSTS, CSP, `X-Content-Type-Options`.
- **No token revocation.** JWTs are stateless with an expiry; a stolen token is valid until
  it expires, and there is no refresh or blacklist. Signing out is client-side only.
- **No suspension for `user` accounts.** An admin can suspend a *creator*; there is no
  equivalent for a user (Roadmap Phase 12).
- **`NODE_ENV=production` is doing a lot of load-bearing work.** It is the only thing keeping
  the seed routes and the dev top-up provider off a public deployment.

---

## What to work on next

### Phase 6 — push notifications (recommended)

The single largest gap. A backgrounded socket is a dead socket, so today **neither an
incoming call nor a chat message reaches a phone whose app is not in the foreground.**
Nothing the app can do works around it. It also unblocks the one Phase 5 item left unticked:
telling a creator when they have been suspended or restored.

Needs: FCM + APNs, device-token registration per user, VoIP push for calls (CallKit /
ConnectionService), and ringing the callee by push rather than only by socket.

### Deployment — AWS

Render is the testing environment only; production goes to AWS at the end. Three things that
must be true there and are not automatic:

- **`NODE_ENV=production`.** Without it the dev-only `/api/seed/*` routes are mounted —
  anyone can create an admin account or mint unlimited credits — and the dev top-up provider
  stays enabled, which is an unauthenticated endpoint that credits wallets.
- **Mongo must be a replica set.** Billing, subscriptions and content unlocks all use
  transactions. On a standalone `mongod` every one of them fails silently and the platform
  runs unbilled.
- **The security gaps above** (CORS, rate limiting, headers) should be closed as part of the
  deploy, not after it.

Also needed: the S3 bucket per `infra/s3/README.md` (lifecycle rule, CORS,
block-public-access on), and the coturn TURN server actually running.

### Known debt, carried forward

- **Rotate the msg91 auth key** — it was shared in plaintext and has SMS send rights.
- **Horizontal scaling is not possible yet.** Presence, the call registry and the chat
  session registry are all in-process memory. A second instance breaks calling and chat.
  Needs the Socket.IO Redis adapter.
- **Chat media deletion is best-effort ~24h.** The API stops serving an expired attachment
  exactly on time, but S3's lifecycle sweep is daily so the object may survive ~48h. If
  "disappears in 24 hours" ever becomes user-facing copy, that needs a scheduled worker.
- **Nothing is reviewed before it goes live** — deliberate, see above.

---

## Working agreement for the next session

- **TDD.** Failing test first. The suite must be green at every commit.
- **No test may touch the network.** Mock at the module boundary with
  `jest.unstable_mockModule`, as `providers/msg91.js` and `storage/providers/s3.js` already
  are. Anything that moves money needs `tests/helpers/testDbReplSet.js`.
- **Conventions:** ES modules; routes → controllers → services; thin controllers that throw
  `AppError`; `@swagger` JSDoc above every route; business logic in services.
- **`walletService.applyTransaction` stays the only thing that mutates a balance.**
- **Every new env var goes into `backend/.env.example`** in the same change, with a comment
  saying what breaks without it.
- **Cursor pagination on every list endpoint. Never offset.**
- **`jest.config.mjs` caps `maxWorkers` at 50% — don't remove it.** Each DB suite spins up
  its own `mongodb-memory-server`; at full parallelism they raced for ports
  (`Port "34155" already in use`) and starved the interval-driven billing suite. Halving the
  workers made the suite deterministic *and* faster (5.2s vs 8s).
- Commit per meaningful step, not in one lump.
- Keep the guides in `implementation-guide/` current — two app teams build from them, and a
  stale guide is worse than none.

---

## Running it locally

```bash
# backend — needs a replica-set Mongo for anything that moves money
cd backend && npm install
cp .env.example .env          # set MONGO_URI and JWT_SECRET at minimum
npm run dev                   # :3000, /api-docs, /admin

# test console
cd test-frontend && npm install
npm run dev                   # :3001
```

`test-frontend/README.md` has the three-tab end-to-end script and a list of the awkward cases
worth breaking on purpose — draining a wallet mid-chat, replaying a top-up webhook, blocking
someone mid-conversation, suspending a creator while a user has their profile open.

Without S3 configured, media endpoints return `503`, so there are no photos, content posts or
chat attachments. Everything else works, and a creator is live without a photo.

---

## Frontend guides — GitHub links

Repo: <https://github.com/BeyonderSS/fidha_dating_app>

| Guide | Link |
|---|---|
| **Index / start here** | [implementation-guide/README.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/README.md) |
| Auth (OTP) | [auth-otp.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/auth-otp.md) |
| Creator profiles, discovery, access verdicts | [creator-profiles.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/creator-profiles.md) |
| Content & subscriptions | [content-and-subscriptions.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/content-and-subscriptions.md) |
| Chat | [chat.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/chat.md) |
| Media uploads | [media-uploads.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/media-uploads.md) |
| Calling (WebRTC) | [calling.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/calling.md) |
| Billing | [billing.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/billing.md) |
| Roles & wallet (partly superseded) | [auth-and-wallet.md](https://github.com/BeyonderSS/fidha_dating_app/blob/main/implementation-guide/auth-and-wallet.md) |

Live API docs (Swagger, generated from the route code) are at `/api-docs` on whatever host is
running. If a guide and `/api-docs` disagree, `/api-docs` wins.

---

## What the moderation-flip commit says

For reference, since it is the most recent change on `main`:

```
feat(moderation)!: replace the pre-publication gate with reactive admin takedown

Product decision: nothing waits for review. Creators are live from signup,
posts publish on creation, and uploaded media is viewable at once. An admin
takes things DOWN after the fact instead of letting them up in the first place.

BREAKING (admin API only — no external consumer yet):
  GET  /api/admin/creators/pending     ->  GET /api/admin/creators?state=
  POST /api/admin/creators/:id/approve ->  /restore
  POST /api/admin/creators/:id/reject  ->  /suspend
  GET  /api/admin/content/pending      ->  GET /api/admin/content?state=
  POST /api/admin/content/:id/approve  ->  /restore
  POST /api/admin/content/:id/reject   ->  /takedown
  stats: approvedCreators -> liveCreators, pendingCreators -> suspendedCreators,
         content.pending  -> content.takenDown

The names changed because the semantics did: "approve" for something that is
already live is actively misleading.

- Three schema defaults flipped to approved/published. `pending` and
  `unverified` stay in every enum so a real review queue can be switched on
  later with no migration.
- A suspension or takedown also flips the ATTACHED MEDIA to rejected —
  otherwise hiding a creator would leave their photos publicly resolvable.
- Restore issues a NEW publishedAt, so a post returns to the top of the feed
  rather than back into history where nobody would see it again.
- POST /api/provider/me/verification now only records the voice sample. A live
  creator who replaces it stays live, and a suspended one cannot un-suspend
  themselves by re-uploading.
- Admin panel and test console reworked around suspend/restore and takedown/
  restore, with one button per row: a live thing can only be taken down, a
  downed thing can only be restored.

Fixed while in here: the suite was intermittently red (1-2 of 589) from
mongodb-memory-server port collisions and from the interval-driven billing
suite starving under full parallelism. jest maxWorkers is capped at 50%, which
made it deterministic across 6 consecutive runs AND faster (5.2s vs 8s). The
billing suite's remaining wall-clock waits are now condition-based.

589 tests, 35 suites, green. Docs, guides, CLAUDE.md and ROADMAP updated.

NOT YET VERIFIED against a live server — see HANDOFF-PROMPT.md.
```
