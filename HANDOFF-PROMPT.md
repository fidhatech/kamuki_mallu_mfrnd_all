# Handoff — current state and what comes next

Last updated: 2026-09-05, after Phase 5 (creator platform) shipped and the test console was
brought up to cover it.

---

## Where the project is

| | Phase | State |
|---|---|---|
| ✅ | 1 — Accounts, roles, wallet + ledger | Shipped |
| ✅ | 2 — WebRTC calling, signaling, TURN | Shipped |
| ✅ | 3 — Per-minute call billing | Shipped |
| ✅ | 4 — Mobile OTP auth, bypass numbers, admin panel | Shipped |
| ✅ | 5 — **Creator platform** | Shipped — profiles, verification, media, content, subscriptions, chat, discovery, blocking, top-up seam, moderation |
| ⬜ | 6 — Push notifications | **Next, and the biggest gap** |
| ⬜ | 7 — Real payments | Provider seam exists; no gateway |
| ⬜ | 8 — Payouts & KYC | Not started |
| ⬜ | 10 — Voice rooms · 11 — AI companion · 12 — Moderation queue | Not started |

`ROADMAP.md` is authoritative and ticked. Phase 9 (subscriptions + exclusive content) shipped
early, inside Phase 5.

**Backend: 586 tests, 35 suites, all green. `npm run lint` clean.**

The test console (`test-frontend/`) exercises every one of those features end to end and was
verified against a live server: full REST journey, the chat socket path with real billing
ticks, and webhook idempotency.

---

## Read these first, in this order

1. `CLAUDE.md` — architecture, conventions, and the environment gotchas that cause silent
   failures.
2. `ROADMAP.md` — what is done, what is next, and the open technical debt.
3. `.claude/docs/superpowers/specs/2026-09-05-creator-platform-design.md` — the Phase 5
   design. Still the best explanation of *why* the system is shaped this way.
4. `implementation-guide/README.md` — the frontend contract, with per-app reading orders.

The four load-bearing ideas, in one paragraph each:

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

---

## What to work on next

### Phase 6 — push notifications (recommended)

The single largest gap. A backgrounded socket is a dead socket, so today **neither an
incoming call nor a chat message reaches a phone whose app is not in the foreground.**
Nothing the app can do works around it. It also unblocks the one Phase 5 item left unticked:
notifying a creator when they are approved or rejected.

Needs: FCM + APNs, device-token registration per user, VoIP push for calls (CallKit /
ConnectionService), and ringing the callee by push rather than only by socket.

### Deployment — AWS

Render is the testing environment only; production goes to AWS at the end. Two things that
must be true there and are not automatic:

- **`NODE_ENV=production`.** Without it the dev-only `/api/seed/*` routes are mounted —
  anyone can create an admin account or mint unlimited credits — and the dev top-up provider
  stays enabled, which is an unauthenticated endpoint that credits wallets.
- **Mongo must be a replica set.** Billing, subscriptions and content unlocks all use
  transactions. On a standalone `mongod` every one of them fails silently and the platform
  runs unbilled.

Also needed at deploy time: the S3 bucket per `infra/s3/README.md` (lifecycle rule, CORS,
block-public-access on), and the coturn TURN server actually running.

### Known debt, carried forward

- **Rotate the msg91 auth key** — it was shared in plaintext and has SMS send rights.
- **Horizontal scaling is not possible yet.** Presence, the call registry and the chat
  session registry are all in-process memory. A second instance breaks calling and chat.
  Needs the Socket.IO Redis adapter.
- **Chat media deletion is best-effort ~24h.** The API stops serving an expired attachment
  exactly on time, but S3's lifecycle sweep is daily so the object may survive ~48h. If
  "disappears in 24 hours" ever becomes user-facing copy, that needs a scheduled worker.
- **Moderation is unstaffed.** Nothing a creator publishes is visible until someone clicks
  approve. That is a product/ops question, not an engineering one, but an empty queue means
  an empty app.

---

## Working agreement for the next session

Whatever the task:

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
- Commit per meaningful step, not in one lump.
- Keep the frontend guides in `implementation-guide/` current — two app teams build from
  them, and a stale guide is worse than none.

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

`test-frontend/README.md` has the full three-tab end-to-end script (creator, user, admin) and
a list of the awkward cases worth poking at deliberately — draining a wallet mid-chat,
replaying a top-up webhook, blocking someone mid-conversation.

Without S3 configured, media endpoints return `503`, which blocks creator verification and
therefore blocks a creator from going live. Everything else works.
