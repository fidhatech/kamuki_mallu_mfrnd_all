# Admin Console — Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `admin-console/`, a new Next.js project that is the real, good-looking admin
tool for Fidha — login, platform dashboard, creator management (including the new
pricing/access/availability/profile overrides and live call/chat status), content
moderation, bypass numbers, and the audit log.

**Architecture:** Copied and stripped from `test-frontend/` (same stack, same
`lib/session.ts` and `lib/api.ts` conventions), rebuilt with shadcn/ui as the component
library and a sidebar app shell instead of `test-frontend`'s tab rail. The
`frontend-design:frontend-design` skill drives the visual language, starting with the
login page and the sidebar shell, before the rest of the pages are built to match it.

**Tech Stack:** Next.js 16, React 19, Tailwind CSS 4, TypeScript, shadcn/ui (installed via
its MCP server, configured this session in `.mcp.json`), ESLint flat config.

**Spec:** `.claude/docs/superpowers/specs/2026-09-07-admin-console-design.md` — see its
"Frontend" section. **Depends on the companion backend plan**,
`.claude/docs/superpowers/plans/2026-09-07-admin-console-backend.md` — every page in this
plan calls an endpoint that plan adds or enriches. Run that plan first; this one assumes
`GET /api/admin/creators` returns the enriched shape and `GET/PATCH
/api/admin/creators/:id*` exist.

## Global Constraints

- Next.js 16 / React 19 — this is **not** the Next.js in the model's training data. Before
  writing any App Router code, read the relevant guide under
  `admin-console/node_modules/next/dist/docs/` (same instruction `test-frontend/AGENTS.md`
  gives; copy that file verbatim into the new project in Task 1).
- ES modules / standard Next App Router conventions — `"use client"` at the top of any
  component using state or browser APIs, server components by default otherwise.
- Cursor pagination only, never offset — every list call here already returns
  `nextCursor`; carry it through, don't invent page numbers.
- No secrets in the repo. `.env.example` documents `NEXT_PUBLIC_API_BASE_URL`; real values
  go in `.env.local` (gitignored).
- Runs on port `3002` (`test-frontend` uses `3001`) so both can run side by side.
- No Jest suite — matches `test-frontend`. Verification is `npm run lint`, `npx tsc
  --noEmit`, `npm run build`, and manual click-through against a running backend.
- Before installing any shadcn component, prefer checking it via the shadcn MCP tools
  (`mcp__shadcn__view_items_in_registries`, `mcp__shadcn__get_item_examples_from_registries`)
  over recalling its API from memory — the registry is the source of truth for exact
  props/structure, especially for the multi-part `sidebar` component.

---

### Task 1: Scaffold the project

**Files:**
- Create: `admin-console/package.json`, `admin-console/tsconfig.json`,
  `admin-console/next.config.ts`, `admin-console/postcss.config.mjs`,
  `admin-console/eslint.config.mjs`, `admin-console/.gitignore`,
  `admin-console/.env.example`, `admin-console/AGENTS.md`, `admin-console/CLAUDE.md`,
  `admin-console/app/layout.tsx`, `admin-console/app/globals.css`,
  `admin-console/app/page.tsx` (temporary placeholder, replaced in Task 6)
- Modify: `/home/beyonder/builds/fidha_dating_app/CLAUDE.md` (repository-structure list)

**Interfaces:**
- Produces: a runnable, empty Next.js project at `admin-console/` with shadcn/ui
  initialized (`admin-console/components.json`, `admin-console/lib/utils.ts` with the `cn`
  helper). Every later task adds to this scaffold.

- [ ] **Step 1: Copy the base config from `test-frontend`**

```bash
mkdir -p admin-console
cp test-frontend/tsconfig.json admin-console/tsconfig.json
cp test-frontend/next.config.ts admin-console/next.config.ts
cp test-frontend/postcss.config.mjs admin-console/postcss.config.mjs
cp test-frontend/eslint.config.mjs admin-console/eslint.config.mjs
cp test-frontend/.gitignore admin-console/.gitignore
cp test-frontend/AGENTS.md admin-console/AGENTS.md
```

Create `admin-console/CLAUDE.md`:

```
@AGENTS.md
```

Create `admin-console/package.json`:

```json
{
  "name": "admin-console",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev -p 3002",
    "build": "next build",
    "start": "next start -p 3002",
    "lint": "eslint"
  },
  "dependencies": {
    "next": "16.2.10",
    "react": "19.2.4",
    "react-dom": "19.2.4"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4",
    "@types/node": "^20",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "eslint": "^9",
    "eslint-config-next": "16.2.10",
    "tailwindcss": "^4",
    "typescript": "^5"
  }
}
```

Create `admin-console/.env.example`:

```
# Backend API base URL (no trailing slash). Inlined into the client at build time.
# Copy to .env.local to use.
NEXT_PUBLIC_API_BASE_URL=http://localhost:3000
```

- [ ] **Step 2: Install dependencies and initialize shadcn/ui**

```bash
cd admin-console && npm install
npx shadcn@latest init -d
```

`-d` accepts shadcn's defaults (New York style, neutral base color, CSS variables) so this
step is non-interactive; the design pass in Task 4 adjusts the theme tokens deliberately —
this step just needs `components.json` and `lib/utils.ts` to exist.

- [ ] **Step 3: Minimal app shell so the project boots**

Create `admin-console/app/globals.css`:

shadcn's init step already wrote Tailwind's `@import "tailwindcss"` plus its own
`:root`/`.dark` CSS variable blocks into this file — leave those in place. Do not
hand-write a competing theme here; Task 4 (frontend-design pass) is where the palette
actually gets chosen.

Create `admin-console/app/layout.tsx`:

```tsx
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fidha Admin",
  description: "Admin console for the Fidha creator platform.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
```

Create `admin-console/app/page.tsx` (placeholder, replaced by Task 6's dashboard):

```tsx
export default function Home() {
  return <main className="p-8">Admin console scaffold OK.</main>;
}
```

- [ ] **Step 4: Verify the scaffold builds and lints clean**

Run: `cd admin-console && npm run lint && npx tsc --noEmit && npm run build`
Expected: all three clean. Then `npm run dev` and confirm `http://localhost:3002` shows
"Admin console scaffold OK." in the browser.

- [ ] **Step 5: Add `admin-console/` to the root CLAUDE.md**

In `/home/beyonder/builds/fidha_dating_app/CLAUDE.md`, under "Repository structure", add a
bullet after the `test-frontend/` line:

```
- `admin-console/` — Next.js 16 admin console (shadcn/ui): creator management, pricing/
  access/availability overrides, content moderation, bypass numbers, audit log. The real
  admin tool going forward; `backend/public/admin/index.html` stays as the always-reachable
  static fallback.
```

- [ ] **Step 6: Commit**

```bash
git add admin-console CLAUDE.md
git commit -m "chore(admin-console): scaffold Next.js project with shadcn/ui"
```

---

### Task 2: Data layer — `lib/session.ts`, `lib/types.ts`, `lib/api.ts`

**Files:**
- Create: `admin-console/lib/session.ts`, `admin-console/lib/types.ts`,
  `admin-console/lib/api.ts`

**Interfaces:**
- Produces: `getBaseUrl`, `getToken`, `getUser`, `saveSession`, `clearSession` (from
  `session.ts`); every type later tasks import from `types.ts`; the `api` object every
  later task calls for data.

- [ ] **Step 1: Copy `session.ts` verbatim**

```bash
cp test-frontend/lib/session.ts admin-console/lib/session.ts
```

- [ ] **Step 2: Write `lib/types.ts`**

Create `admin-console/lib/types.ts`:

```ts
export type Role = "user" | "service_provider" | "admin";

export interface SessionUser {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  role: Role;
}

export type Cursor = string | null;

export type AccessMode = "open" | "subscribers_only";
export type VerificationState = "unverified" | "pending" | "approved" | "rejected";

export interface Pricing {
  audioPerMinute: number;
  videoPerMinute: number;
  chatPerMinute: number;
  subscriptionWeekly: number;
}

export interface AccessRules {
  audio: AccessMode;
  video: AccessMode;
  chat: AccessMode;
}

export interface Availability {
  acceptingCalls: boolean;
  acceptingChats: boolean;
}

export interface MediaView {
  url: string;
  expiresIn: number;
  mediaId: string;
  kind: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  expiresAt: string | null;
}

/* ---------- Admin: creator list + detail ---------- */

export interface AdminCreator {
  userId: string;
  live: boolean;
  online: boolean;
  inCall: boolean;
  inChat: boolean;
  walletBalance: number;
  earningsTotal: number;
  stats: { subscriberCount: number; contentCount: number };
  name: string | null;
  phone: string | null;
  displayName: string | null;
  bio: string | null;
  gender: string | null;
  languages: string[];
  categories: string[];
  pricing: Pricing;
  verification: {
    state: VerificationState;
    voiceSampleId: string | null;
    rejectionReason: string | null;
    reviewedAt: string | null;
  };
  profilePhotoId: string | null;
  updatedAt: string | null;
}

export interface EarningsTotals {
  calls: number;
  chat: number;
  content: number;
  subscriptions: number;
  total: number;
}

export interface LiveSessionDetail {
  callId?: string;
  sessionId?: string;
  threadId?: string;
  callType?: "audio" | "video";
  status: string;
  startedAt: string | null;
  minutesBilled: number;
  ratePerMinuteSnapshot: number;
  otherPartyId: string;
}

export interface LiveStatus {
  online: boolean;
  call: LiveSessionDetail | null;
  chat: LiveSessionDetail | null;
}

export interface CreatorDetail {
  userId: string;
  name: string | null;
  displayName: string | null;
  bio: string | null;
  profilePhotoId: string | null;
  coverPhotoId: string | null;
  gender: "female" | "male" | "other" | null;
  dateOfBirth: string | null;
  age: number | null;
  languages: string[];
  categories: string[];
  pricing: Pricing;
  access: AccessRules;
  availability: Availability;
  verification: {
    state: VerificationState;
    voiceSampleId: string | null;
    reviewedAt: string | null;
    rejectionReason: string | null;
  };
  stats: { subscriberCount: number; contentCount: number; totalEarnedCredits: number };
  updatedAt: string | null;
  phone: string | null;
  live: boolean;
  earnings: { balance: number; totals: EarningsTotals };
  liveStatus: LiveStatus;
}

/* ---------- Admin: content ---------- */

export interface AdminContent {
  id: string;
  live: boolean;
  creatorId: string;
  caption: string | null;
  visibility: "public" | "subscribers" | "paid";
  priceCredits: number | null;
  mediaIds: string[];
  previewMediaId: string | null;
  moderationState: string;
  publishedAt: string | null;
  createdAt: string;
}

export interface PlatformStats {
  users: number;
  creators: number;
  liveCreators: number;
  suspendedCreators: number;
  content: { total: number; takenDown: number };
  activeSubscriptions: number;
  calls: number;
  chatSessions: number;
  creditsInCirculation: number;
  creatorEarnings: Omit<EarningsTotals, "total">;
}

/* ---------- Bypass numbers ---------- */

export interface BypassNumber {
  id: string;
  phone: string;
  code: string;
  role: "user" | "service_provider";
  name: string;
  note: string | null;
  isActive: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ---------- Audit log ---------- */

export interface AuditLogRow {
  id: string;
  action: string;
  actorId: string | null;
  phone: string | null;
  meta: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}
```

- [ ] **Step 3: Write `lib/api.ts`**

Create `admin-console/lib/api.ts`:

```ts
import { getBaseUrl, getToken } from "./session";
import type {
  AdminContent,
  AdminCreator,
  AuditLogRow,
  BypassNumber,
  CreatorDetail,
  Cursor,
  LiveStatus,
  MediaView,
  PlatformStats,
  Role,
  SessionUser,
} from "./types";

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  auth = true,
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  if (auth) {
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${getBaseUrl()}${path}`, { ...init, headers });
    const text = await res.text();
    const body = text ? JSON.parse(text) : {};
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: body?.error?.message || body?.message || res.statusText,
      };
    }
    return { ok: true, status: res.status, data: body as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "network error",
    };
  }
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : "";
};

export const api = {
  /* ───────────── Auth ───────────── */

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: SessionUser }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify(body) },
      false,
    ),

  me: () => request<{ user: SessionUser }>("/api/auth/me"),

  /* ───────────── Media ───────────── */

  viewUrl: (mediaId: string) => request<MediaView>(`/api/media/${mediaId}/view-url`),

  /* ───────────── Admin: creators ───────────── */

  adminCreators: (p: { cursor?: Cursor; limit?: number; state?: string } = {}) =>
    request<{ creators: AdminCreator[]; nextCursor: Cursor }>(
      `/api/admin/creators${qs({ cursor: p.cursor, limit: p.limit, state: p.state })}`,
    ),

  adminCreatorDetail: (id: string) => request<CreatorDetail>(`/api/admin/creators/${id}`),

  adminCreatorLiveStatus: (id: string) =>
    request<LiveStatus>(`/api/admin/creators/${id}/live-status`),

  suspendCreator: (id: string, reason: string) =>
    request<AdminCreator>(`/api/admin/creators/${id}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  restoreCreator: (id: string) =>
    request<AdminCreator>(`/api/admin/creators/${id}/restore`, { method: "POST" }),

  overrideCreatorPricing: (
    id: string,
    body: Partial<Record<"audioPerMinute" | "videoPerMinute" | "chatPerMinute" | "subscriptionWeekly", number>>,
  ) =>
    request<CreatorDetail>(`/api/admin/creators/${id}/pricing`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorAccess: (id: string, body: Partial<Record<"audio" | "video" | "chat", "open" | "subscribers_only">>) =>
    request<CreatorDetail>(`/api/admin/creators/${id}/access`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorAvailability: (id: string, body: Partial<Record<"acceptingCalls" | "acceptingChats", boolean>>) =>
    request<CreatorDetail>(`/api/admin/creators/${id}/availability`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  overrideCreatorProfile: (id: string, body: Record<string, unknown>) =>
    request<CreatorDetail>(`/api/admin/creators/${id}/profile`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  /* ───────────── Admin: content ───────────── */

  adminContent: (p: { cursor?: Cursor; limit?: number; state?: string } = {}) =>
    request<{ content: AdminContent[]; nextCursor: Cursor }>(
      `/api/admin/content${qs({ cursor: p.cursor, limit: p.limit, state: p.state })}`,
    ),

  takedownContent: (id: string, reason: string) =>
    request<AdminContent>(`/api/admin/content/${id}/takedown`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  restoreContent: (id: string) =>
    request<AdminContent>(`/api/admin/content/${id}/restore`, { method: "POST" }),

  /* ───────────── Admin: stats ───────────── */

  stats: () => request<PlatformStats>("/api/admin/stats"),

  /* ───────────── Admin: bypass numbers ───────────── */

  bypassNumbers: () =>
    request<{ bypassEnabled: boolean; bypassNumbers: BypassNumber[] }>(
      "/api/admin/bypass-numbers",
    ),

  createBypassNumber: (body: {
    phone: string;
    code: string;
    role: Role;
    name: string;
    note?: string;
    isActive?: boolean;
    expiresAt?: string | null;
  }) =>
    request<{ bypassNumber: BypassNumber }>("/api/admin/bypass-numbers", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateBypassNumber: (id: string, body: Record<string, unknown>) =>
    request<{ bypassNumber: BypassNumber }>(`/api/admin/bypass-numbers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  deleteBypassNumber: (id: string) =>
    request<void>(`/api/admin/bypass-numbers/${id}`, { method: "DELETE" }),

  /* ───────────── Admin: audit log ───────────── */

  auditLogs: (p: { action?: string; limit?: number } = {}) =>
    request<{ auditLogs: AuditLogRow[] }>(
      `/api/admin/audit-logs${qs({ action: p.action, limit: p.limit })}`,
    ),
};
```

**Note for the implementer:** check the actual `GET /api/admin/audit-logs` response shape
against `backend/src/controllers/admin.controller.js`'s `listAuditLogs` before wiring Task
9 (Audit log page) — this plan assumes `{ auditLogs: AuditLogRow[] }` by analogy with the
other list endpoints; adjust the type/destructuring in that task if the real shape differs
(e.g. a bare array, or a different field name).

- [ ] **Step 4: Verify it compiles**

Run: `cd admin-console && npx tsc --noEmit`
Expected: clean (no consumers yet, but the file itself must type-check standalone).

- [ ] **Step 5: Commit**

```bash
git add admin-console/lib
git commit -m "feat(admin-console): data layer — session, types, api client"
```

---

### Task 3: Install shadcn components and build the auth guard

**Files:**
- Create: `admin-console/components/AuthGate.tsx`
- Modify: `admin-console/app/page.tsx` (wraps content behind the auth check; the real
  dashboard body still comes from Task 6)

**Interfaces:**
- Consumes: `api.login`, `api.me` (Task 2); `saveSession`, `getUser`, `clearSession` (Task
  2's `session.ts`).
- Produces: `<AuthGate onAuthed={(user: SessionUser) => void} />` — every later page task
  assumes a signed-in admin (`getUser()` returns non-null) because `app/page.tsx`'s guard,
  extended in Task 5, protects them.

- [ ] **Step 1: Install the components this task needs**

```bash
cd admin-console && npx shadcn@latest add button input label card
```

- [ ] **Step 2: Build `AuthGate`**

Create `admin-console/components/AuthGate.tsx`:

```tsx
"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { api } from "../lib/api";
import { saveSession } from "../lib/session";
import type { SessionUser } from "../lib/types";

export function AuthGate({ onAuthed }: { onAuthed: (user: SessionUser) => void }) {
  const [email, setEmail] = useState("admin@fidha.local");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const login = async () => {
    setBusy(true);
    setError(null);
    const res = await api.login({ email, password });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Sign-in failed");
      return;
    }
    if (res.data.user.role !== "admin") {
      setError("This account is not an admin.");
      return;
    }
    saveSession(res.data.token, res.data.user);
    onAuthed(res.data.user);
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Fidha Admin</CardTitle>
          <CardDescription>
            Admin accounts sign in with email and password — there is no phone/OTP path for
            this role.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && login()}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && login()}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            className="w-full"
            disabled={busy || !email || !password}
            onClick={login}
          >
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
```

This is a functional first pass — Task 4 replaces its visual treatment (not its logic) with
a design the `frontend-design` skill produces.

- [ ] **Step 3: Wire it into `app/page.tsx`**

Replace `admin-console/app/page.tsx` with:

```tsx
"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "../components/AuthGate";
import { getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser());
    setReady(true);
  }, []);

  if (!ready) return null;
  if (!user) return <AuthGate onAuthed={setUser} />;
  return <main className="p-8">Signed in as {user.name}. Dashboard comes in Task 6.</main>;
}
```

- [ ] **Step 4: Verify manually**

Run the backend (`cd backend && npm run dev`, with a Mongo replica set per
`HANDOFF-PROMPT.md`'s boot procedure) and `cd admin-console && npm run dev`. Open
`http://localhost:3002`, sign in with the bootstrapped admin credentials from
`backend/.env`, and confirm it lands on the "Signed in as …" placeholder. Try a wrong
password and confirm the error message renders.

- [ ] **Step 5: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add admin-console/components/AuthGate.tsx admin-console/app/page.tsx admin-console/components/ui
git commit -m "feat(admin-console): admin email/password auth gate"
```

---

### Task 4: Design pass — login page and visual language

**Files:**
- Modify: `admin-console/app/globals.css` (theme tokens), `admin-console/components/AuthGate.tsx`
  (restyled, same logic as Task 3)

**Interfaces:**
- Consumes: Task 3's `AuthGate` logic (state, handlers) — this task only changes markup/
  classes/tokens, not behavior.
- Produces: the visual language (color tokens, typography, spacing rhythm) later page
  tasks (6-9) follow. Nothing downstream imports new symbols from this task; it sets
  precedent, not interfaces.

- [ ] **Step 1: Invoke the design skill**

Run the `frontend-design:frontend-design` skill with this brief: *"Design the login page
and overall visual language for `admin-console/`, a Next.js + shadcn/ui admin dashboard for
a paid creator platform (calls, chat, content, subscriptions). Audience: internal ops/admin
staff, not end users — should feel precise and trustworthy, not playful. Needs a light and
dark theme (shadcn's CSS-variable convention in `globals.css`). Deliverable: the color
token values, typography choices (font pairing), and the restyled login page markup."*

- [ ] **Step 2: Apply the resulting theme tokens**

Update the CSS variable values in `admin-console/app/globals.css`'s `:root` and `.dark`
blocks (written by `shadcn init` in Task 1) to the palette the skill produced. Keep the
variable *names* shadcn's init generated (`--background`, `--foreground`, `--primary`,
etc.) — change only their values, so every shadcn component installed in later tasks
inherits the theme automatically with no per-component overrides.

- [ ] **Step 3: Restyle `AuthGate.tsx`**

Rewrite the JSX/className structure per the skill's login-page design, keeping the exact
same state variables, handlers (`login`, `busy`, `error`), and `Card`/`Input`/`Label`/
`Button` components from Task 3 — this step changes layout and styling, not logic.

- [ ] **Step 4: Verify manually**

`npm run dev`, open `http://localhost:3002`, confirm the login page matches the design
intent, and toggle the OS/browser color scheme to confirm both light and dark render
correctly (no unstyled flashes, no illegible contrast).

- [ ] **Step 5: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add admin-console/app/globals.css admin-console/components/AuthGate.tsx
git commit -m "design(admin-console): apply visual language to login page and theme tokens"
```

---

### Task 5: App shell — shadcn sidebar, navigation, sign-out

**Files:**
- Create: `admin-console/components/AppShell.tsx`
- Modify: `admin-console/app/page.tsx` (dashboard route now renders inside `AppShell`;
  placeholder body replaced for real in Task 6)
- Create: `admin-console/app/creators/page.tsx`, `admin-console/app/creators/[id]/page.tsx`,
  `admin-console/app/content/page.tsx`, `admin-console/app/bypass-numbers/page.tsx`,
  `admin-console/app/audit-log/page.tsx` — placeholder bodies only (`<main>Coming in Task
  N</main>`), so navigation has real routes to link to; each is filled in by its own task
  below.

**Interfaces:**
- Consumes: Task 3/4's auth state pattern (`getUser`, `clearSession`).
- Produces: `<AppShell user={SessionUser}>{children}</AppShell>` — wraps every
  authenticated page from here on. Later tasks (6-9) assume they render as `{children}`
  inside this shell and don't repeat the sidebar/header themselves.

- [ ] **Step 1: Fetch the sidebar block via the shadcn MCP first**

Before writing any code, call `mcp__shadcn__view_items_in_registries` for
`@shadcn/sidebar` and `mcp__shadcn__get_item_examples_from_registries` for a usage example.
The sidebar is a multi-file block (`SidebarProvider`, `Sidebar`, `SidebarContent`,
`SidebarMenu`, `SidebarTrigger`, and a mobile sheet variant) — install and wire it per what
the registry actually returns, not from memory, since its exact composition can differ by
shadcn version.

```bash
npx shadcn@latest add sidebar separator avatar dropdown-menu badge
```

- [ ] **Step 2: Build `AppShell`**

Create `admin-console/components/AppShell.tsx` using the installed sidebar primitives.
Structure (adapt exact component names/props to what Step 1 returned):

- `SidebarProvider` wraps the whole shell.
- `Sidebar` contains a header (product name "Fidha Admin"), a `SidebarMenu` with one item
  per route — Dashboard (`/`), Creators (`/creators`), Content (`/content`), Bypass Numbers
  (`/bypass-numbers`), Audit Log (`/audit-log`) — each using Next's `Link` and highlighting
  the active route via `usePathname()`.
- A footer area showing the signed-in admin's name/email and a "Sign out" action
  (`DropdownMenu` off an `Avatar`) that calls `clearSession()` and a passed-in
  `onSignOut: () => void`.
- The main content area renders `<SidebarTrigger />` (for mobile) plus `{children}`.

Signature:

```tsx
"use client";

export function AppShell({
  user,
  onSignOut,
  children,
}: {
  user: SessionUser;
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  /* ... */
}
```

- [ ] **Step 3: Wire the auth guard + shell into every route**

Update `admin-console/app/page.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "../components/AuthGate";
import { AppShell } from "../components/AppShell";
import { clearSession, getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser());
    setReady(true);
  }, []);

  if (!ready) return null;
  if (!user) return <AuthGate onAuthed={setUser} />;
  return (
    <AppShell user={user} onSignOut={() => setUser(null)}>
      <main className="p-6">Dashboard comes in Task 6.</main>
    </AppShell>
  );
}
```

Every other route file created in this task follows the exact same pattern (auth check →
`AuthGate` or `AppShell`), just with its own placeholder `<main>`. This repetition is
deliberate — Next's App Router has no shared client-side layout state across routes without
extra plumbing this project doesn't need, and each page task below replaces only its own
`<main>` body, not this shell.

- [ ] **Step 4: Verify manually**

`npm run dev`, sign in, confirm the sidebar renders with all five links, clicking each
navigates to its placeholder, the active link is visually distinguished, and sign-out
returns to the login page.

- [ ] **Step 5: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add admin-console/components/AppShell.tsx admin-console/app
git commit -m "feat(admin-console): sidebar app shell and route scaffolding"
```

---

### Task 6: Dashboard (`/`) — platform stats

**Files:**
- Modify: `admin-console/app/page.tsx` (replace the placeholder `<main>`)

**Interfaces:**
- Consumes: `api.stats()` → `PlatformStats` (Task 2).

- [ ] **Step 1: Install components this page needs**

```bash
cd admin-console && npx shadcn@latest add skeleton
```

- [ ] **Step 2: Implement**

Replace the placeholder `<main>` in `admin-console/app/page.tsx`'s authenticated branch
with a component that, on mount, calls `api.stats()` and renders a responsive grid of
`Card`s — one per stat: Users, Creators, Live, Suspended, Posts, Taken down, Active
subscriptions, Chat sessions, Credits in circulation, and the four `creatorEarnings`
entries — each showing the value or a `Skeleton` while loading. Poll every 8 seconds
(`setInterval`, cleared on unmount) so the numbers stay current without a manual refresh,
matching the cadence `test-frontend`'s `ModerationPanel` already uses.

- [ ] **Step 3: Verify manually**

With the backend running and seeded (or freshly seeded — a single `service_provider`
signup is enough), confirm every stat tile renders a number and updates if you take an
action (e.g., suspend a creator in another tab) within 8 seconds.

- [ ] **Step 4: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/page.tsx
git commit -m "feat(admin-console): platform stats dashboard"
```

---

### Task 7: Creators list (`/creators`)

**Files:**
- Modify: `admin-console/app/creators/page.tsx`

**Interfaces:**
- Consumes: `api.adminCreators`, `api.suspendCreator`, `api.restoreCreator` (Task 2).
- Produces: nothing new consumed downstream — `/creators/[id]` (Task 8) links here but
  doesn't import from this file.

- [ ] **Step 1: Install components this page needs**

```bash
cd admin-console && npx shadcn@latest add table dialog textarea sonner
```

Add `<Toaster />` (from the `sonner` install) once to `admin-console/app/layout.tsx`'s
`<body>`, alongside `{children}`, so every page can call `toast(...)`.

- [ ] **Step 2: Implement**

Replace the placeholder `<main>` in `admin-console/app/creators/page.tsx` with a component
that:

- On mount and on a "live only / suspended only / all" filter toggle, calls
  `api.adminCreators({ limit: 30, state })` and renders rows in a `Table`: name/displayName,
  phone, a `Badge` for live/suspended, `Badge`s for online/in-call/in-chat, the four
  pricing fields, `walletBalance`, `earningsTotal`, subscriber/content counts.
- Each row links (Next `Link`) to `/creators/{userId}` for the detail page.
- Each row has a Suspend button (live rows) or Restore button (suspended rows). Suspend
  opens a `Dialog` with a `Textarea` for the required reason (mirroring
  `ModerationPanel.tsx`'s `askReason` behavior, but as a dialog instead of `window.prompt` —
  a native browser prompt doesn't fit a polished admin tool); Restore fires directly. Both
  call `load()` again afterward and show a `toast` with the result.
- A "Refresh" button and the same auto-poll-every-8s pattern as the dashboard.

- [ ] **Step 3: Verify manually**

Seed at least two creators (`POST /api/seed/user` with `role: "service_provider"` against
the dev-only seed route, or sign up through `test-frontend`). Confirm the list shows both,
suspend one with a reason, confirm it flips to "suspended" and the badge updates, restore
it, confirm it flips back. Confirm the state filter narrows correctly.

- [ ] **Step 4: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/creators/page.tsx admin-console/app/layout.tsx admin-console/components/ui
git commit -m "feat(admin-console): creators list with suspend/restore"
```

---

### Task 8: Creator detail (`/creators/[id]`) — profile, live status, overrides

**Files:**
- Modify: `admin-console/app/creators/[id]/page.tsx`

**Interfaces:**
- Consumes: `api.adminCreatorDetail`, `api.adminCreatorLiveStatus`,
  `api.overrideCreatorPricing/Access/Availability/Profile`, `api.suspendCreator`,
  `api.restoreCreator`, `api.viewUrl` (Task 2).

- [ ] **Step 1: Install components this page needs**

```bash
cd admin-console && npx shadcn@latest add tabs switch form
```

- [ ] **Step 2: Implement**

Replace the placeholder `<main>` in `admin-console/app/creators/[id]/page.tsx` (a client
component reading `id` via `useParams()`) with a page laid out as:

- A header card: displayName/name, phone, `live` badge, verification state, and the
  suspend/restore action (same dialog-with-reason pattern as Task 7's list, reused here for
  the single creator).
- A "Live status" card that calls `api.adminCreatorLiveStatus(id)` on mount and every 5
  seconds (`setInterval`, cleared on unmount — this is the endpoint built specifically to be
  polled): shows Online/Offline, and if `call` or `chat` is non-null, the other party's id,
  elapsed `minutesBilled`, and `ratePerMinuteSnapshot`.
- An "Earnings & wallet" card showing `earnings.balance` and each `earnings.totals` entry
  (calls/chat/content/subscriptions/total) from the one-time `adminCreatorDetail` fetch.
- A voice sample player: if `verification.voiceSampleId` is set, a button that calls
  `api.viewUrl(voiceSampleId)` and renders an `<audio controls src={url} />` (same
  lazy-load-on-click pattern as `test-frontend`'s `ModerationPanel.playSample`).
- A `Tabs` component with four panels — Pricing, Access, Availability, Profile — each a
  small form seeded from the detail response's current values:
  - Pricing: four number inputs (audioPerMinute, videoPerMinute, chatPerMinute,
    subscriptionWeekly), a Save button calling `api.overrideCreatorPricing(id, changedFields)`
    with only the fields the admin actually edited (to match the backend's "provide at
    least one" contract and avoid clobbering fields the admin didn't touch), then reloading
    the detail and showing a `toast`.
  - Access: three `Select`-or-toggle controls (open / subscribers_only) for
    audio/video/chat, same save pattern via `api.overrideCreatorAccess`.
  - Availability: two `Switch` controls (acceptingCalls, acceptingChats), same save pattern
    via `api.overrideCreatorAvailability`.
  - Profile: displayName, bio, gender, languages, categories (comma-separated text inputs
    that split/join on save), same save pattern via `api.overrideCreatorProfile`.

Track "changed since load" per tab locally (a dirty-fields set) so Save only sends fields
the admin touched, and disable Save when nothing changed.

- [ ] **Step 3: Verify manually**

Open a creator's detail page. Edit pricing, save, reload the page, confirm the new prices
persisted (and that `GET /api/provider/me/pricing` from that creator's own login in
`test-frontend` reflects the same change). Repeat for access, availability, and a profile
field. Start a real call between two `test-frontend` sessions (one as that creator, one as a
user) and confirm the live-status card picks up "in call" within 5 seconds and clears when
the call ends.

- [ ] **Step 4: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/creators/[id]/page.tsx admin-console/components/ui
git commit -m "feat(admin-console): creator detail page with live status and overrides"
```

---

### Task 9: Content (`/content`), Bypass numbers (`/bypass-numbers`), Audit log (`/audit-log`)

**Files:**
- Modify: `admin-console/app/content/page.tsx`, `admin-console/app/bypass-numbers/page.tsx`,
  `admin-console/app/audit-log/page.tsx`

**Interfaces:**
- Consumes: `api.adminContent`, `api.takedownContent`, `api.restoreContent`,
  `api.bypassNumbers`, `api.createBypassNumber`, `api.updateBypassNumber`,
  `api.deleteBypassNumber`, `api.auditLogs` (Task 2).

- [ ] **Step 1: Content page**

Same structure as Task 7's creators list (list + filter + `Dialog`-with-reason takedown /
direct restore + `toast`), applied to `AdminContent` rows: caption, visibility badge, price,
media count, live/down badge.

- [ ] **Step 2: Bypass numbers page**

A `Table` of existing entries (phone, code shown in plaintext per the existing API's
documented intent, role, name, note, active badge, expiry) plus a "New bypass number"
`Dialog` with a form (phone, code, role select, name, note, isActive switch, optional
expiry date) calling `api.createBypassNumber`, an inline edit `Dialog` per row calling
`api.updateBypassNumber`, and a delete action (confirm via `Dialog`, not a raw `confirm()`)
calling `api.deleteBypassNumber`. Show the `bypassEnabled` kill-switch flag from the list
response prominently (a banner) since it explains why entries might exist but do nothing.

- [ ] **Step 3: Audit log page**

Before implementing, re-check the real response shape of `GET /api/admin/audit-logs`
against `backend/src/controllers/admin.controller.js`'s `listAuditLogs` handler (flagged as
an assumption in Task 2) and adjust `AuditLogRow`/the `auditLogs` call in `lib/api.ts` and
`lib/types.ts` if it differs. Then render a read-only `Table` (newest first): timestamp,
action, actorId, phone, a formatted `meta` (pretty-printed JSON is fine — this is an
internal debugging view, not end-user copy), and an action-filter `Select` populated from
the same enum values documented on the existing route's `@swagger` block
(`bypass_login`, `bypass_created`, `bypass_updated`, `bypass_deleted`, `admin_login`,
`admin_bootstrapped`, `admin_override_creator`).

- [ ] **Step 4: Verify manually**

Take down and restore a piece of content; create, edit, and delete a bypass number; confirm
each shows up correctly and that an override you made in Task 8 appears in the audit log
with the right `section` in its `meta`.

- [ ] **Step 5: Lint and type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add admin-console/app/content/page.tsx admin-console/app/bypass-numbers/page.tsx admin-console/app/audit-log/page.tsx admin-console/components/ui admin-console/lib
git commit -m "feat(admin-console): content moderation, bypass numbers, and audit log pages"
```

---

### Task 10: Final QA pass, README, and end-to-end verification

**Files:**
- Create: `admin-console/README.md`
- No code changes expected unless QA turns up a bug — if it does, fix it in the file it
  belongs to and note the fix in this task's commit.

- [ ] **Step 1: Full build/lint/type-check**

Run: `cd admin-console && npm run lint && npx tsc --noEmit && npm run build`
Expected: all three clean.

- [ ] **Step 2: Write `admin-console/README.md`**

Mirror `test-frontend/README.md`'s shape: how to run it (`npm install`, copy `.env.example`
to `.env.local`, `npm run dev` on `:3002`, requires the backend running with a replica-set
Mongo per the procedure in `HANDOFF-PROMPT.md`), and a short click-through script covering:
sign in → dashboard loads stats → suspend/restore a creator → open a creator's detail page
and override its pricing, access, and availability → confirm the change is visible from
that creator's own `test-frontend` session → take down/restore a post → create/edit/delete
a bypass number → confirm the override actions appear in the audit log.

- [ ] **Step 3: Run the full end-to-end script by hand**

Follow the script just written, against a real running backend (replica-set Mongo per
`HANDOFF-PROMPT.md`'s boot procedure), start to finish. Fix anything that doesn't work as
described before calling this done.

- [ ] **Step 4: Commit**

```bash
git add admin-console/README.md
git commit -m "docs(admin-console): README and end-to-end verification script"
```
