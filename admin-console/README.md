# Fidha Admin Console

The real admin tool for the Fidha platform: sign in with an admin account, see platform
stats, manage creators (suspend/restore, and override their pricing, access rules,
availability and profile), moderate content, manage bypass numbers, and read the audit log.

`backend/public/admin/index.html` still exists as an always-reachable static fallback (no
build step) — this app is meant to replace it for day-to-day use.

## Run it

The backend runs on port **3000**, `test-frontend` runs on **3001**, so this app runs on
**3002**:

```bash
npm install
cp .env.example .env.local   # set NEXT_PUBLIC_API_BASE_URL if not localhost:3000
npm run dev                  # http://localhost:3002
```

Sign in with the admin credentials from `backend/.env` (`ADMIN_BOOTSTRAP_EMAIL` /
`ADMIN_BOOTSTRAP_PASSWORD`, bootstrapped on the backend's first run). Admin accounts have no
phone/OTP path — email + password only.

The backend needs a **replica-set Mongo** for anything that moves money or touches a
profile row under a transaction — see the procedure in the repo root's `HANDOFF-PROMPT.md`
(or wherever the current handoff doc lives) for spinning one up with
`mongodb-memory-server` for local work.

## What's here

| Route | What it does |
|---|---|
| `/` | Platform stats dashboard, polling every 8s |
| `/creators` | Every creator, live/suspended filter, suspend/restore |
| `/creators/[id]` | Full detail: profile, live call/chat status (polls every 5s), earnings & wallet, voice sample, and the pricing/access/availability/profile override forms |
| `/content` | Every post, live/taken-down filter, takedown/restore |
| `/bypass-numbers` | CRUD against the existing bypass-number API |
| `/audit-log` | Read-only feed of `AuthAuditLog` rows, filterable by action |

## End-to-end check

1. Sign in.
2. Dashboard loads real numbers within a couple of seconds.
3. `/creators` — suspend a creator with a reason, confirm the badge flips to "suspended";
   restore it, confirm it flips back.
4. Open a creator's detail page. In the **Pricing** tab, change a rate and save; reload the
   page and confirm it persisted. Repeat for **Access** and **Availability**. Confirm the
   change is visible from that creator's own session in `test-frontend` (its Profile panel
   reads the same fields).
5. Start a real call or chat session between two `test-frontend` sessions (one as that
   creator, one as a user) and confirm the creator's detail page shows "in call" / "in chat"
   within 5 seconds, and clears when the session ends.
6. `/content` — take a post down with a reason, confirm it 404s for the user in
   `test-frontend`; restore it, confirm it's visible again.
7. `/bypass-numbers` — create, edit, and delete an entry.
8. `/audit-log` — confirm the pricing override from step 4 shows up as
   `admin_override_creator` with the changed fields (and their new values) in its `meta`.

## Conventions

Same stack and conventions as `test-frontend/`: this is Next.js 16 / React 19 (not the
Next.js in most training data — read `node_modules/next/dist/docs/` before writing App
Router code that isn't already here), no Jest suite (verification is `npm run lint`,
`npx tsc --noEmit`, `npm run build`, and manual use), cursor pagination on every list, one
token per browser tab (`sessionStorage`).

Component library is shadcn/ui (`base-nova` style, `@base-ui/react` primitives) — install
new components with `npx shadcn@latest add <name>`, don't hand-roll a primitive that already
exists in the registry.
