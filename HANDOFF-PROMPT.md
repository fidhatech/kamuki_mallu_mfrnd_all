# Handoff prompt — paste this into a fresh session

Copy everything inside the fence below as your first message in a new session, from the repo root.

---

```
Implement Phase 5 of Fidha: the creator platform.

The approved design spec is at
.claude/docs/superpowers/specs/2026-09-05-creator-platform-design.md

Read it first, in full, along with CLAUDE.md. The spec is the contract — every
model, endpoint, socket event, and decision is already settled there. Don't
re-litigate the design or re-run brainstorming; implement what it says. If you
find a genuine contradiction or gap in the spec, say so and propose a fix
rather than silently choosing.

Build in the order given in the spec's "Build order" section. Commit after each
numbered step with the whole suite green. Do not batch all thirteen steps into
one commit.

Working agreement:

- TDD. Write the failing test first, then the implementation. The exhaustive
  accessService truth table in step 3 is the highest-value test file in this
  phase — do not shortcut it.
- The 227 existing tests must stay green at every commit. Step 4 rewrites
  working, money-moving billing code; if those tests go red, stop and fix
  before continuing.
- No test may touch AWS or any network. Mock S3 at the module boundary with
  jest.unstable_mockModule, the same way providers/msg91.js is already mocked.
- Follow the existing conventions: ES modules, routes -> controllers ->
  services, thin controllers that throw AppError, @swagger JSDoc above every
  route, business logic in services.
- walletService.applyTransaction stays the only thing that mutates a balance.
- Every new environment variable goes into backend/.env.example in the same
  change, with a comment saying what breaks without it.
- Cursor pagination on every list endpoint. Never offset.
- Media bytes never pass through Node — presigned S3 upload and download only.

Deliverables, all of them:

- The implementation, tested and committed step by step.
- New frontend guides in implementation-guide/: creator-profiles.md,
  content-and-subscriptions.md, chat.md, media-uploads.md. Match the depth and
  tone of the existing auth-otp.md — the two app teams (user app and creator
  app) must be able to build against these without asking questions. Cover
  every REST endpoint, every socket event with payloads, the WebRTC flow where
  it now intersects access checks, error-code-to-user-copy tables, and the
  mobile concerns that actually bite: optimistic message sending and
  reconciliation, upload progress and retry, reconnect and missed-message
  backfill, and what to render for each accessService verdict.
- Updates to implementation-guide/README.md and calling.md, since calls now run
  access checks.
- infra/s3/lifecycle.json plus the aws CLI command to apply it.
- Refreshed CLAUDE.md architecture section, and ROADMAP.md ticked.
- Run npm run lint and npm test from backend/ before the final commit, and
  report the actual numbers.

Push to main when everything is green.

Two things to keep in view as you work:

- If time runs short, steps 1-9 are the product; 10-13 can follow in another
  session. Cut from the end, never the middle.
- Push notifications (Roadmap Phase 6) are still unbuilt, so chat and calls
  will not reach a backgrounded phone. Note it in the chat guide so the app
  teams aren't surprised, but don't build it here.

Start by reading the spec and CLAUDE.md, then give me a short plan for step 1
before you write code.
```

---

## What is already decided (so the fresh session doesn't ask again)

| Question | Decision |
|---|---|
| How is chat billed? | Timed session, per minute, like a call |
| Does chat/calling need a subscription? | The creator decides, per feature |
| Are paid content unlocks permanent? | The creator decides, per item |
| How exact is the 24h media deletion? | S3 lifecycle, best-effort ~24h |
| Payment gateway? | Deferred — provider seam only, `dev` provider behind it |
| Gender in the schema? | Optional profile field, not the role enum |

## Why a fresh session

This one is carrying the full history of Phases 1–4 plus a long msg91 debugging thread. A clean session starting from the spec has more room for the actual implementation, which is large.

## Before you start it

Two things from the current session are still open and are worth clearing first, because both affect the environment the new work runs in:

- **`NODE_ENV` is not set to `production` on Render.** The dev-only `/api/seed/*` routes are publicly reachable on the live API right now — anyone can create an admin account or mint unlimited wallet credits. Set it in Render → Environment and redeploy.
- **The msg91 auth key is still unrotated** after being shared in plaintext.

Neither blocks the implementation session, but the first one is a live hole in a deployed API.
