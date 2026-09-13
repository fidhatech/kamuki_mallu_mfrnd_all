# Admin Dashboard Revamp — Frontend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Revamp `admin-console/`'s entire visual language toward the "Framer-Dashboard" system
(dark-canvas-first, pill controls, surface-lift cards, one gradient hero, curated Magic UI
motion) in both themes, and wire up UI for the three new backend capabilities (search/filters,
bulk actions, analytics) from the companion backend plan.

**Architecture:** Design-system tokens and shared primitives land first (Tasks 1-6) so every
later page task consumes an already-updated `components/ui/*` and `globals.css` rather than
fighting stale styles. Feature UI (search/filter/bulk/analytics) is wired directly into the
restyled pages rather than as a separate pass — each list page's task includes both the visual
revamp and its new feature UI together, since they touch the same JSX.

**Tech Stack:** Next.js 16 / React 19 (App Router — read `node_modules/next/dist/docs/` before
any pattern you're not sure is current), Tailwind CSS v4, shadcn/ui (`base-nova` style,
`@base-ui/react` primitives), `next-themes`, `motion` (new dependency), `recharts` (new
dependency), Magic UI components (new, installed via shadcn's registry mechanism).

**Spec:** `.claude/docs/superpowers/specs/2026-09-13-admin-dashboard-revamp-design.md`
(section "Visual design system — Framer-Dashboard" and "Frontend: page-by-page")

**Companion plan:** `.claude/docs/superpowers/plans/2026-09-13-admin-dashboard-revamp-backend.md`
— Tasks 10 and 11 below assume its Tasks 1-4 (search/filter, bulk endpoints) are already merged;
Task 9 assumes its Task 5 (analytics endpoint) is merged. If run out of order, stub the
consuming `lib/api.ts` calls against the documented shapes in the backend plan and revisit once
the backend lands.

## Global Constraints

- Every existing page's data-fetching, mutation, pagination, and auth logic is unchanged —
  only markup/className/component composition, plus the additive feature UI below.
- Cursor pagination ("Load more") stays exactly as implemented on `/creators` and `/content`.
- The four override tabs' dirty-field-tracking (`PricingForm`/`AccessForm`/`AvailabilityForm`/
  `ProfileForm` in `app/creators/[id]/page.tsx`) is untouched — only their JSX/className layer
  changes.
- Existing `htmlFor`/`id` label associations and `Switch` `aria-label`s are preserved (or
  improved) on every form touched.
- `AuthedShell`'s `GET /api/auth/me` re-validation-on-mount is untouched.
- **Verification for every task** (not repeated per-task below): `npm run lint && npx tsc
  --noEmit && npm run build`, all clean, plus a manual look at `npm run dev` (port 3002) in
  both light and dark theme for the page(s) that task touched.
- Both themes (light and dark) must look deliberate after every task that touches
  `globals.css` or a shared primitive — never leave one theme unstyled.
- Commit after each task, following this repo's existing small-commit convention
  (`git log` in `admin-console/` shows the pattern: `feat(admin-console): <what>`,
  `design(admin-console): <what>`).

---

## Task 1: Add dependencies and install Magic UI components

**Files:**
- Modify: `admin-console/package.json` (new deps)
- Create: `admin-console/components/magicui/number-ticker.tsx`, `magic-card.tsx`,
  `border-beam.tsx`, `animated-list.tsx`, `blur-fade.tsx`, `animated-theme-toggler.tsx`,
  `dot-pattern.tsx` (exact paths depend on the shadcn CLI's output — it installs Magic UI
  items under `components/magicui/` by convention; confirm after running the installer)

**Interfaces:**
- Produces: seven new components, each exporting the named component matching its file (e.g.
  `NumberTicker` from `number-ticker.tsx`), consumed by Tasks 6-12.

- [ ] **Step 1: Install `motion` and `recharts`**

Run: `cd admin-console && npm install motion recharts`

- [ ] **Step 2: Install the seven Magic UI components via the shadcn CLI**

Run each of these from `admin-console/`:

```bash
npx shadcn@latest add "https://magicui.design/r/number-ticker.json"
npx shadcn@latest add "https://magicui.design/r/magic-card.json"
npx shadcn@latest add "https://magicui.design/r/border-beam.json"
npx shadcn@latest add "https://magicui.design/r/animated-list.json"
npx shadcn@latest add "https://magicui.design/r/blur-fade.json"
npx shadcn@latest add "https://magicui.design/r/animated-theme-toggler.json"
npx shadcn@latest add "https://magicui.design/r/dot-pattern.json"
```

If any installer reports a peer-dependency conflict against React 19, re-run that one command
with `--legacy-peer-deps` rather than skipping it.

- [ ] **Step 3: Verify the build still passes**

Run: `npm run build`
Expected: succeeds. If a component's default export name collides with an existing import
(unlikely, but check `animated-theme-toggler.tsx` doesn't clash with the existing `ThemeToggle`
in `components/AppShell.tsx` — they're separate files, this just confirms no accidental
overwrite happened), resolve before moving on.

- [ ] **Step 4: Commit**

```bash
git add admin-console/package.json admin-console/package-lock.json admin-console/components/magicui
git commit -m "chore(admin-console): add motion, recharts, and curated Magic UI components"
```

---

## Task 2: Extend the API client and types for search, bulk actions, and analytics

**Files:**
- Modify: `admin-console/lib/types.ts`
- Modify: `admin-console/lib/api.ts`

**Interfaces:**
- Produces: `BulkResult` type, `AnalyticsResponse` type; `api.adminCreators` gains `q`,
  `category`, `language` params; `api.adminContent` gains `q`, `visibility` params;
  `api.bulkSuspendCreators`, `api.bulkRestoreCreators`, `api.bulkTakedownContent`,
  `api.bulkRestoreContent`, `api.analytics` — all consumed by Tasks 9-11.

- [ ] **Step 1: Add types**

In `admin-console/lib/types.ts`, add near `AuditLogRow`:

```typescript
/* ---------- Bulk actions ---------- */

export interface BulkResult {
  succeeded: string[];
  failed: { id: string; error: string }[];
}

/* ---------- Analytics ---------- */

export type AnalyticsRange = "7d" | "30d" | "90d";

export interface EarningsDayPoint {
  date: string;
  calls: number;
  chat: number;
  content: number;
  subscriptions: number;
}

export interface ActivityDayPoint {
  date: string;
  calls: number;
  chatSessions: number;
  signups: number;
}

export interface AnalyticsResponse {
  range: AnalyticsRange;
  earnings: EarningsDayPoint[];
  activity: ActivityDayPoint[];
}
```

- [ ] **Step 2: Extend `api.ts`**

In `admin-console/lib/api.ts`, change the `adminCreators` and `adminContent` signatures and add
new methods:

```typescript
  adminCreators: (
    p: {
      cursor?: Cursor;
      limit?: number;
      state?: string;
      q?: string;
      category?: string;
      language?: string;
    } = {},
  ) =>
    request<{ creators: AdminCreator[]; nextCursor: Cursor }>(
      `/api/admin/creators${qs({
        cursor: p.cursor,
        limit: p.limit,
        state: p.state,
        q: p.q,
        category: p.category,
        language: p.language,
      })}`,
    ),
```

(replace the existing `adminCreators` entry with this one). Then, immediately after
`suspendCreator`/`restoreCreator`:

```typescript
  bulkSuspendCreators: (ids: string[], reason: string) =>
    request<BulkResult>(`/api/admin/creators/bulk-suspend`, {
      method: "POST",
      body: JSON.stringify({ ids, reason }),
    }),

  bulkRestoreCreators: (ids: string[]) =>
    request<BulkResult>(`/api/admin/creators/bulk-restore`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
```

Change `adminContent` the same way (`q`, `visibility` added to both the param type and the
`qs(...)` call), and add after `takedownContent`/`restoreContent`:

```typescript
  bulkTakedownContent: (ids: string[], reason: string) =>
    request<BulkResult>(`/api/admin/content/bulk-takedown`, {
      method: "POST",
      body: JSON.stringify({ ids, reason }),
    }),

  bulkRestoreContent: (ids: string[]) =>
    request<BulkResult>(`/api/admin/content/bulk-restore`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
```

And after `stats`:

```typescript
  analytics: (range?: AnalyticsRange) =>
    request<AnalyticsResponse>(`/api/admin/analytics${qs({ range })}`),
```

Add `AnalyticsRange`, `AnalyticsResponse`, `BulkResult` to the `import type { ... } from
"./types"` block at the top of the file.

- [ ] **Step 3: Verify**

Run: `npx tsc --noEmit`
Expected: clean (nothing consumes the new methods yet, so this only checks the file itself
type-checks).

- [ ] **Step 4: Commit**

```bash
git add admin-console/lib/types.ts admin-console/lib/api.ts
git commit -m "feat(admin-console): API client support for search, bulk actions, and analytics"
```

---

## Task 3: Design tokens — palette, spacing, radius in `globals.css`

**Files:**
- Modify: `admin-console/app/globals.css`

**Interfaces:**
- Produces: updated `:root` / `.dark` custom-property values that every existing component
  already consumes by name — no component file needs to change for this task alone.

- [ ] **Step 1: Rewrite the palette**

Replace the `:root` block's color values (keep every property name — only values change) with
the Framer-Dashboard **light** palette: paper background, near-white cards, dark ink, the
amber signal color kept as `--ring`/`--chart-1` (same hue family already in the current
`:root`, oklch(0.62 0.14 68) — keep it, it already satisfies "one signal color"), red
`--destructive` kept as-is (already WCAG-checked). Add one new token pair inside the existing
`@theme inline` block's spirit — since shadcn's token set has no "surface-1"/"surface-2" names,
represent that ladder using the existing `--card`/`--popover`/`--accent` steps (already three
steps in both current blocks) rather than inventing new custom properties components don't
consume.

Replace the `.dark` block's color values with the Framer-Dashboard **dark** palette:
`--background` near-black (target oklch L in the 0.15-0.18 range — measurably close to
DESIGN.md's near-black canvas while staying inside this file's own documented CIE L*
methodology; check with `getComputedStyle` the way the existing comment on `--background`
already does, and record the measured ratio in a comment, matching the file's existing style
for `--destructive`/`--input`), `--card`/`--popover` one lift up, `--accent` a second lift,
`--foreground` near-white. Keep `--destructive` and `--ring` values as they are today (already
WCAG-checked, already the reserved-red / amber-signal pair the spec keeps).

- [ ] **Step 2: Widen the radius scale toward DESIGN.md's card/input targets**

Change `--radius: 0.5rem;` (appears in `:root`) to `--radius: 0.9rem;` in `:root`, and add the
same line to `.dark` if `.dark` doesn't already inherit it (check — if `.dark` has no
`--radius` override today, it inherits `:root`'s; leave it inheriting). This shifts every
existing consumer of `--radius-md`/`--radius-xl`/etc. (already computed in the `@theme inline`
block from `--radius`) toward the spec's ~10px input / ~20px card targets without introducing
new token names.

- [ ] **Step 3: Widen the spacing scale**

Tailwind v4's default spacing scale is already used implicitly via utility classes (`p-4`,
`gap-2`, etc.) across every page — this plan does **not** redefine Tailwind's base spacing
scale (that would require re-deriving every `p-*`/`gap-*` class already in the codebase, out of
scope for a token-file change). Skip a literal 5px-base spacing scale for this pass; note this
explicitly as a deliberate, smaller deviation from the spec's literal wording — the practical
effect (generous, consistent spacing) is already what Tailwind's default scale gives every
existing page.

- [ ] **Step 4: Verify both themes**

Run: `npm run dev`, open `http://localhost:3002` (sign in), toggle the theme switch, and check:
background/card/text contrast reads correctly in both themes, no default-shadcn-blue or
unstyled flash. Then:

Run: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/globals.css
git commit -m "design(admin-console): Framer-Dashboard palette and radius scale, both themes"
```

---

## Task 4: Typography — Geist/Mona Sans headings + Inter Variable body

**Files:**
- Modify: `admin-console/app/layout.tsx`
- Modify: `admin-console/app/globals.css` (only the `--font-*` variable wiring, not the palette
  touched in Task 3)

**Interfaces:**
- Produces: `--font-heading`, `--font-sans` pointing at the new families; `--font-mono`
  unchanged (IBM Plex Mono stays).

- [ ] **Step 1: Swap the font imports**

In `layout.tsx`, replace the `IBM_Plex_Sans`/`IBM_Plex_Sans_Condensed` imports and instances
with:

```typescript
import { Geist, Inter, IBM_Plex_Mono } from "next/font/google";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: ["500", "600"],
  display: "swap",
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});
```

If `next/font/google` throws (Geist not resolvable at build time in this Next.js version),
replace `Geist` with a self-hosted **Mona Sans** using `next/font/local` instead — download
the variable font file into `admin-console/public/fonts/`, wire it via
`localFont({ src: "../public/fonts/Mona-Sans.woff2", variable: "--font-mona" })`, and use
`--font-mona` in place of `--font-geist` below. Don't silently fall back to IBM Plex — the
whole point of this task is the type swap.

Update the `className` on `<html>`:

```typescript
className={`${geist.variable} ${inter.variable} ${plexMono.variable} h-full`}
```

- [ ] **Step 2: Rewire the font variables in `globals.css`**

In the `:root` block, change:

```css
    --font-sans: var(--font-inter), ui-sans-serif, system-ui, sans-serif;
    --font-heading: var(--font-geist), var(--font-inter), ui-sans-serif, system-ui, sans-serif;
    --font-mono: var(--font-plex-mono), ui-monospace, "SFMono-Regular", monospace;
```

(replacing the three existing `--font-sans`/`--font-heading`/`--font-mono` lines — same
property names, new value chain).

- [ ] **Step 3: Enable Inter's documented OpenType character variants**

Add to the `body` rule in the `@layer base` block at the bottom of `globals.css`:

```css
  body {
    @apply bg-background text-foreground;
    font-feature-settings: "cv05", "cv11", "ss03";
  }
```

- [ ] **Step 4: Verify**

Run: `npm run dev`, confirm headings render in the new display face and body text is visibly
Inter (not IBM Plex) in both themes. Then:

Run: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/layout.tsx admin-console/app/globals.css
git commit -m "design(admin-console): swap type system to Geist (or Mona Sans) + Inter Variable"
```

---

## Task 5: Shared UI primitives — pill buttons, card surface-lift, badge/input shape

**Files:**
- Modify: `admin-console/components/ui/button.tsx`
- Modify: `admin-console/components/ui/card.tsx`
- Modify: `admin-console/components/ui/badge.tsx`
- Modify: `admin-console/components/ui/input.tsx`

**Interfaces:**
- Produces: no prop/signature changes to any of these four components — every existing call
  site across every page keeps working unmodified; only the rendered shape changes.

- [ ] **Step 1: Pill-shape buttons**

In `button.tsx`, in `buttonVariants`'s base class string, change `rounded-lg` to `rounded-full`.
Leave every `variant`/`size` branch and every other class untouched — this one substring change
is DESIGN.md's most visible signature ("every CTA is a pill").

- [ ] **Step 2: Card surface-lift default**

In `card.tsx`, `Card`'s className currently uses `bg-card` with `ring-1 ring-foreground/10`.
Change the ring to a subtler, DESIGN.md-flavored border-only treatment that reads as
surface-lift rather than an outlined box:

```typescript
      className={cn(
        "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-2xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/5 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
        className,
      )}
```

(two changes from the current string: `rounded-xl` → `rounded-2xl` for a slightly softer card
corner closer to the spec's 20px target given Task 3's widened `--radius`; `ring-foreground/10`
→ `ring-foreground/5` for a quieter edge that leans on background-color lift, not a visible
outline, to signal elevation).

- [ ] **Step 3: Badge and input shape**

In `badge.tsx`, find the base variant class string (likely `rounded-md` or similar) and change
it to `rounded-full` — badges become small pills, matching DESIGN.md's chip vocabulary.
In `input.tsx`, confirm its rounded class already resolves via `--radius-md` (it should, as a
form control) — if it hardcodes `rounded-md` directly rather than via the `--radius-*` scale,
leave it; Task 3's `--radius` change already moved this value.

- [ ] **Step 4: Verify across a few pages**

Run: `npm run dev`, visit `/`, `/creators`, `/bypass-numbers` and confirm every button and badge
now renders pill-shaped in both themes, and no layout breaks (a pill shape on a very short
icon-only button can clip — check `AppShell`'s `SidebarTrigger` and `ThemeToggle` icon buttons
specifically). Then:

Run: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/components/ui/button.tsx admin-console/components/ui/card.tsx admin-console/components/ui/badge.tsx admin-console/components/ui/input.tsx
git commit -m "design(admin-console): pill buttons/badges and surface-lift card shape"
```

---

## Task 6: `AppShell` revamp — pill nav, animated theme toggler, persisted sidebar state

**Files:**
- Modify: `admin-console/components/AppShell.tsx`

**Interfaces:**
- Consumes: `AnimatedThemeToggler` from `components/magicui/animated-theme-toggler.tsx` (Task 1).
- Produces: no prop changes to `AppShell`'s own `{ user, onSignOut, children }` signature —
  `AuthedShell` (which renders it) needs no changes.

- [ ] **Step 1: Replace `ThemeToggle` with the Magic UI animated toggler**

Remove the local `ThemeToggle` function entirely. Import `AnimatedThemeToggler` from
`../components/magicui/animated-theme-toggler` (adjust the path to wherever Task 1's installer
actually placed it) and render it in the header in place of `<ThemeToggle />`:

```tsx
<AnimatedThemeToggler className="inline-flex size-7 items-center justify-center rounded-full hover:bg-sidebar-accent" />
```

Check the installed component's actual prop API (`className`, or does it manage its own click
handler reading `next-themes` directly?) before finalizing this line — the Magic UI
`next-themes`-flavored demo variant (`animated-theme-toggler-next-themes-demo`) is the one to
follow if the base component doesn't already read `useTheme()` itself.

- [ ] **Step 2: Pill-shaped nav items**

`SidebarMenuButton` already renders as a `Link`-wrapped button; give the active/hover state a
pill treatment by adding to its className (check `ui/sidebar.tsx` for whether
`SidebarMenuButton` accepts a `className` override — it should, as a shadcn primitive):

```tsx
<SidebarMenuButton
  render={<Link href={href} />}
  isActive={isActiveRoute(href, pathname)}
  className="rounded-full"
>
```

- [ ] **Step 3: Persist sidebar collapsed state across navigation**

The known bug: `SidebarProvider` remounts per route (each page wraps itself in `AuthedShell` →
`AppShell` → `SidebarProvider` fresh). Fix using the shadcn sidebar's own documented
cookie-backed pattern — check `components/ui/sidebar.tsx` for a `SIDEBAR_COOKIE_NAME` constant
and whether `SidebarProvider` already reads/writes it (recent shadcn sidebar scaffolds do this
automatically via `document.cookie` in `SidebarProvider`'s internals). If it's already
implemented in the primitive but simply not being read on initial mount, the actual regression
is that each page's `AuthedShell` doesn't pass a stored `defaultOpen` — check `AuthedShell.tsx`
and `layout.tsx` for whether the current sidebar cookie is read server-side (Next's App Router
convention: read the cookie in `layout.tsx` via `next/headers` and pass `defaultOpen` into
`SidebarProvider`). Implement whichever of these two is actually missing after reading
`ui/sidebar.tsx` — this file was not read while writing this plan, so the exact gap must be
confirmed against the real source before choosing the fix.

- [ ] **Step 4: Verify**

Run: `npm run dev`, collapse the sidebar, navigate between `/`, `/creators`, `/content` and
confirm the collapsed state survives navigation. Then:

Run: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/components/AppShell.tsx
git commit -m "design(admin-console): pill nav, animated theme toggler, persisted sidebar state"
```

---

## Task 7: `AuthGate` revamp

**Files:**
- Modify: `admin-console/components/AuthGate.tsx`

**Interfaces:**
- Consumes: `DotPattern` from `components/magicui/dot-pattern.tsx` (Task 1).
- Produces: no prop changes (`{ onAuthed }` signature unchanged).

- [ ] **Step 1: Add the dot-pattern background behind the card**

Wrap the existing outer `<div className="flex min-h-screen items-center justify-center p-6">`
content so `DotPattern` sits absolutely positioned behind the card:

```tsx
<div className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
  <DotPattern className="absolute inset-0 fill-foreground/[0.06] [mask-image:radial-gradient(600px_circle_at_center,white,transparent)]" />
  <div className="relative w-full max-w-[25rem] pb-[6vh]">
    {/* existing Card, unchanged */}
  </div>
</div>
```

- [ ] **Step 2: Confirm the pill button and updated card shape read correctly here**

Task 5 already made every `Button` and `Card` pill/surface-lift by default — no per-component
change needed in this file beyond checking the "Sign in" button (full-width, `h-10 w-full`)
still looks correct as a pill at that width/height (a very wide, short pill can look odd —
if so, reduce to `rounded-2xl` specifically on this one button via an explicit override, but
only if the full-width pill genuinely looks wrong once rendered, not preemptively).

- [ ] **Step 3: Verify in both themes**

Run: `npm run dev`, view `/` signed out, in light and dark.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 4: Commit**

```bash
git add admin-console/components/AuthGate.tsx
git commit -m "design(admin-console): dot-pattern backdrop on the login letterhead"
```

---

## Task 8: Dashboard — Overview section with gradient hero, number-ticker, magic-card

**Files:**
- Modify: `admin-console/app/page.tsx`

**Interfaces:**
- Consumes: `NumberTicker`, `MagicCard`, `BorderBeam`, `DotPattern` (Task 1); existing
  `api.stats()` (unchanged).
- Produces: no change to the page's existing data-fetching (`load`/`useEffect`/8s poll) — only
  the render layer, restructured into an "Overview" section (this task) and a "Trends" section
  (Task 9, same file).

- [ ] **Step 1: Split the earnings tiles out as the gradient hero**

Restructure `STAT_TILES` into two groups: a single hero metric (total creator earnings — sum
`s.creatorEarnings.calls + chat + content + subscriptions`) rendered once, large, with the
gradient treatment; the remaining tiles keep the existing grid. Add a computed hero value in
`Dashboard`:

```tsx
const heroEarnings = stats
  ? stats.creatorEarnings.calls + stats.creatorEarnings.chat + stats.creatorEarnings.content + stats.creatorEarnings.subscriptions
  : null;
```

Render it above the existing grid:

```tsx
<div className="relative overflow-hidden rounded-[1.875rem] bg-gradient-to-br from-violet-600 via-violet-500 to-fuchsia-500 p-8 text-white">
  <DotPattern className="absolute inset-0 fill-white/10 [mask-image:radial-gradient(500px_circle_at_top_right,white,transparent)]" />
  <BorderBeam className="opacity-60" />
  <p className="relative text-sm font-medium tracking-wide text-white/80 uppercase">
    Total creator earnings
  </p>
  <p className="relative mt-2 font-heading text-4xl font-semibold tabular-nums">
    {heroEarnings !== null ? <NumberTicker value={heroEarnings} /> : <Skeleton className="h-10 w-32 bg-white/20" />}
  </p>
</div>
```

(`rounded-[1.875rem]` ≈ 30px, matching DESIGN.md's `xxl` gradient-card radius explicitly, since
this one card is the deliberate exception to Task 5's default card radius.)

- [ ] **Step 2: Wrap each remaining stat tile in `MagicCard`, animate its number**

Replace the existing `STAT_TILES.map(...)` render with `MagicCard` wrapping the current `Card`
content, and `NumberTicker` in place of the plain `{tile.read(stats).toLocaleString()}`:

```tsx
{STAT_TILES.map((tile) => (
  <MagicCard key={tile.key} className="rounded-2xl">
    <Card size="sm" className="border-0 ring-0">
      <CardHeader>
        <CardTitle className="text-xs font-normal tracking-wide text-muted-foreground uppercase">
          {tile.label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {stats ? (
          <span className="font-mono text-2xl font-semibold tabular-nums">
            <NumberTicker value={tile.read(stats)} />
          </span>
        ) : (
          <Skeleton className="h-8 w-20" />
        )}
      </CardContent>
    </Card>
  </MagicCard>
))}
```

Check `MagicCard`'s actual prop API after Task 1's install (some versions of this component
render their own background/border and expect to *be* the card, not wrap one — if so, merge
`Card`'s content directly into `MagicCard`'s children without the nested `Card`, adjusting
classNames so the visual result is one card, not two nested boxes).

- [ ] **Step 3: Verify**

Run: `npm run dev`, watch the dashboard load — numbers should count up, the hero tile should
show the gradient + traveling border beam, magic-card hover spotlight should track the cursor.
Check both themes (the gradient hero especially — confirm text stays legible on the gradient in
light mode too, since the gradient itself doesn't invert with theme).
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 4: Commit**

```bash
git add admin-console/app/page.tsx
git commit -m "design(admin-console): dashboard Overview — gradient hero, animated stat tiles"
```

---

## Task 9: Dashboard — Trends section (analytics charts) and recent-activity feed

**Files:**
- Modify: `admin-console/app/page.tsx`

**Interfaces:**
- Consumes: `api.analytics()` and `api.auditLogs()` (existing), `AnalyticsResponse` type
  (Task 2), `AnimatedList` (Task 1), `recharts`'s `LineChart`/`AreaChart` components.
- Produces: no new exports — this is additive JSX in the same `Dashboard` component from Task 8.

- [ ] **Step 1: Fetch analytics alongside stats**

Add state and a load function, following the existing `stats` pattern (no polling needed here
— trends don't need an 8s refresh; load once per mount, with a manual "Refresh" affordance if
convenient):

```tsx
const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
const [recentActivity, setRecentActivity] = useState<AuditLogRow[]>([]);

useEffect(() => {
  // eslint-disable-next-line react-hooks/set-state-in-effect
  (async () => {
    const res = await api.analytics("30d");
    if (res.ok && res.data) setAnalytics(res.data);
  })();
  (async () => {
    const res = await api.auditLogs({ limit: 8 });
    if (res.ok && res.data) setRecentActivity(res.data.logs);
  })();
}, []);
```

- [ ] **Step 2: Render the earnings and activity charts**

Add a "Trends" section below the Overview grid:

```tsx
<div className="grid gap-4 lg:grid-cols-2">
  <Card>
    <CardHeader><CardTitle className="text-sm">Earnings by day</CardTitle></CardHeader>
    <CardContent className="h-64">
      {analytics && (
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={analytics.earnings}>
            <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Area type="monotone" dataKey="calls" stackId="1" stroke="var(--chart-1)" fill="var(--chart-1)" fillOpacity={0.3} />
            <Area type="monotone" dataKey="chat" stackId="1" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.3} />
            <Area type="monotone" dataKey="content" stackId="1" stroke="var(--chart-3)" fill="var(--chart-3)" fillOpacity={0.3} />
            <Area type="monotone" dataKey="subscriptions" stackId="1" stroke="var(--chart-4)" fill="var(--chart-4)" fillOpacity={0.3} />
          </AreaChart>
        </ResponsiveContainer>
      )}
    </CardContent>
  </Card>
  <Card>
    <CardHeader><CardTitle className="text-sm">Activity by day</CardTitle></CardHeader>
    <CardContent className="h-64">
      {analytics && (
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={analytics.activity}>
            <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d) => d.slice(5)} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Line type="monotone" dataKey="calls" stroke="var(--chart-1)" dot={false} />
            <Line type="monotone" dataKey="chatSessions" stroke="var(--chart-2)" dot={false} />
            <Line type="monotone" dataKey="signups" stroke="var(--chart-3)" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </CardContent>
  </Card>
</div>
```

Import `AreaChart, Area, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer` from
`"recharts"`. `var(--chart-1)` through `--chart-5` already exist in `globals.css` for both
themes (used previously only by shadcn's chart primitives, if any — confirm these CSS custom
properties resolve inside an SVG `stroke`/`fill` context; if Tailwind's `oklch()` values don't
resolve directly as raw CSS custom properties inside recharts' inline SVG props in this Next
version, wrap each with `getComputedStyle` at render time or fall back to the same values
expressed as literal color strings — verify by rendering, don't assume).

- [ ] **Step 3: Recent activity feed**

```tsx
<Card>
  <CardHeader><CardTitle className="text-sm">Recent activity</CardTitle></CardHeader>
  <CardContent>
    <AnimatedList>
      {recentActivity.map((row) => (
        <div key={row.id} className="flex items-center justify-between gap-2 border-b border-border/50 py-2 text-sm last:border-0">
          <span className="font-mono text-xs text-muted-foreground">{row.action}</span>
          <span className="text-xs text-muted-foreground">{new Date(row.createdAt).toLocaleTimeString()}</span>
        </div>
      ))}
    </AnimatedList>
  </CardContent>
</Card>
```

- [ ] **Step 4: Verify**

Run: `npm run dev`, confirm both charts render real data across the 30-day range and the
recent-activity list animates in on load, in both themes.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/page.tsx
git commit -m "feat(admin-console): dashboard Trends charts and recent-activity feed"
```

---

## Task 10: Shared `BulkActionBar` component

**Files:**
- Create: `admin-console/components/BulkActionBar.tsx`

**Interfaces:**
- Produces: `<BulkActionBar count={number} actions={{ label: string; variant?: "destructive" |
  "secondary"; onConfirm: (reason?: string) => Promise<void>; needsReason?: boolean }[]}
  onClear={() => void} />` — one reusable bar for both the creators list (Task 11) and content
  list (Task 12), since both need the identical "N selected · [action buttons] · reason
  dialog" shape against the backend plan's identical `{ succeeded, failed }` response.

- [ ] **Step 1: Write the component**

```tsx
"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Textarea } from "./ui/textarea";

export interface BulkAction {
  label: string;
  variant?: "destructive" | "secondary" | "outline";
  needsReason?: boolean;
  onConfirm: (reason?: string) => Promise<void>;
}

export function BulkActionBar({
  count,
  actions,
  onClear,
}: {
  count: number;
  actions: BulkAction[];
  onClear: () => void;
}) {
  const [pending, setPending] = useState<BulkAction | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  if (count === 0) return null;

  const run = async (action: BulkAction, withReason?: string) => {
    setBusy(true);
    await action.onConfirm(withReason);
    setBusy(false);
    setPending(null);
    setReason("");
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-full border border-border bg-card px-4 py-2">
      <span className="text-sm font-medium">{count} selected</span>
      <div className="flex flex-1 flex-wrap justify-end gap-2">
        {actions.map((action) => (
          <Button
            key={action.label}
            size="sm"
            variant={action.variant ?? "secondary"}
            disabled={busy}
            onClick={() => (action.needsReason ? setPending(action) : run(action))}
          >
            {action.label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </div>

      <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.label} {count} item(s)</DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the affected creators/posts will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant={pending?.variant ?? "destructive"}
              disabled={!reason.trim() || busy}
              onClick={() => pending && run(pending, reason.trim())}
            >
              {pending?.label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
```

- [ ] **Step 2: Verify it type-checks standalone**

Run: `npx tsc --noEmit`
Expected: clean (unused-but-valid file; consumed starting Task 11).

- [ ] **Step 3: Commit**

```bash
git add admin-console/components/BulkActionBar.tsx
git commit -m "feat(admin-console): shared BulkActionBar for creators and content lists"
```

---

## Task 11: Creators list — search/filter UI, bulk selection, blur-fade

**Files:**
- Modify: `admin-console/app/creators/page.tsx`

**Interfaces:**
- Consumes: `api.adminCreators` (Task 2's new `q`/`category`/`language` params),
  `api.bulkSuspendCreators`/`api.bulkRestoreCreators` (Task 2), `BulkActionBar` (Task 10),
  `BlurFade` (Task 1).
- Produces: no change to `CreatorsPage`'s export shape.

- [ ] **Step 1: Add search + filter state, threaded into `loadFirstPage`/`loadMore`**

```tsx
const [q, setQ] = useState("");
const [category, setCategory] = useState("");
const [language, setLanguage] = useState("");
const [selected, setSelected] = useState<Set<string>>(new Set());
```

Update `loadFirstPage`/`loadMore`'s `api.adminCreators({...})` calls to include `q: q ||
undefined, category: category || undefined, language: language || undefined`, and add `q`,
`category`, `language` to the `loadFirstPage` `useCallback` dependency array (alongside the
existing `filter`) so changing any of them re-triggers the effect that calls it (the existing
`useEffect(() => { ...; loadFirstPage(); }, [loadFirstPage])` pattern already re-runs whenever
`loadFirstPage` itself changes identity — no new effect needed, just extend the dependency
array and the debounce below).

Debounce `q` (a keystroke-per-request search is wasteful): use a simple
`useEffect`-with-`setTimeout` debounce, 300ms, updating a separate `debouncedQ` state that's
what actually feeds `loadFirstPage` — don't call the API on every keystroke.

- [ ] **Step 2: Render the search/filter toolbar**

Add above the existing filter-button row:

```tsx
<div className="flex flex-wrap items-center gap-2">
  <Input
    placeholder="Search by name…"
    value={q}
    onChange={(e) => setQ(e.target.value)}
    className="max-w-xs"
  />
  <Input
    placeholder="Category"
    value={category}
    onChange={(e) => setCategory(e.target.value)}
    className="max-w-40"
  />
  <Input
    placeholder="Language"
    value={language}
    onChange={(e) => setLanguage(e.target.value)}
    className="max-w-32"
  />
</div>
```

(Import `Input` from `./ui/input` if not already imported on this page.)

- [ ] **Step 3: Row selection + bulk bar**

Add a checkbox column (import `Checkbox` from `./ui/checkbox` — install it via
`npx shadcn@latest add checkbox` first if it doesn't already exist under `components/ui/`) as
the first `TableHead`/`TableCell` in both header and body rows:

```tsx
<TableHead className="w-8">
  <Checkbox
    checked={creators.length > 0 && selected.size === creators.length}
    onCheckedChange={(checked) =>
      setSelected(checked ? new Set(creators.map((c) => c.userId)) : new Set())
    }
  />
</TableHead>
```

```tsx
<TableCell>
  <Checkbox
    checked={selected.has(c.userId)}
    onCheckedChange={(checked) => {
      const next = new Set(selected);
      checked ? next.add(c.userId) : next.delete(c.userId);
      setSelected(next);
    }}
  />
</TableCell>
```

Render the bar above the table:

```tsx
<BulkActionBar
  count={selected.size}
  onClear={() => setSelected(new Set())}
  actions={[
    {
      label: "Suspend",
      variant: "destructive",
      needsReason: true,
      onConfirm: async (reason) => {
        const res = await api.bulkSuspendCreators([...selected], reason!);
        toast(res.ok ? `${res.data?.succeeded.length ?? 0} suspended` : (res.error ?? "Failed"));
        setSelected(new Set());
        loadFirstPage();
      },
    },
    {
      label: "Restore",
      variant: "secondary",
      onConfirm: async () => {
        const res = await api.bulkRestoreCreators([...selected]);
        toast(res.ok ? `${res.data?.succeeded.length ?? 0} restored` : (res.error ?? "Failed"));
        setSelected(new Set());
        loadFirstPage();
      },
    },
  ]}
/>
```

- [ ] **Step 4: Wrap rows in `BlurFade`**

```tsx
{creators.map((c, i) => (
  <BlurFade key={c.userId} delay={i * 0.02} inView>
    <TableRow>{/* existing row content */}</TableRow>
  </BlurFade>
))}
```

Check whether `BlurFade` renders a `div` wrapper incompatible with being a `<tbody>` child of a
`<table>` (it likely does, which HTML disallows around `<tr>`) — if `npm run build`/browser
console complains about invalid table nesting, apply `BlurFade`'s animation via its
`className`/style output directly on the `TableRow` instead of wrapping it (check the
installed component's actual API for a "wrap vs. clone" mode), rather than shipping broken
table markup.

- [ ] **Step 5: Verify end to end**

Run: `npm run dev`, at `/creators`: type a search term and confirm the list narrows; select
several creators and bulk-suspend with a reason, confirm they flip to suspended and the
selection clears; confirm "Load more" still works with an active filter.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 6: Commit**

```bash
git add admin-console/app/creators/page.tsx
git commit -m "feat(admin-console): search, filters, and bulk suspend/restore on creators list"
```

---

## Task 12: Content list — search/filter UI, bulk selection, blur-fade

**Files:**
- Modify: `admin-console/app/content/page.tsx`

**Interfaces:**
- Consumes: `api.adminContent` (Task 2's `q`/`visibility` params),
  `api.bulkTakedownContent`/`api.bulkRestoreContent` (Task 2), `BulkActionBar` (Task 10),
  `BlurFade` (Task 1).

- [ ] **Step 1-4: Mirror Task 11's steps exactly, adapted to content's fields**

Same debounced `q` state; a `visibility` select (`public|subscribers|paid|""`) in place of
creators' `category`/`language` pair — use the existing `Select` primitive if one exists under
`components/ui/select.tsx` (install via `npx shadcn@latest add select` if not), rather than a
free-text input, since visibility is a closed enum:

```tsx
<Select value={visibility} onValueChange={setVisibility}>
  <SelectTrigger className="max-w-40"><SelectValue placeholder="Visibility" /></SelectTrigger>
  <SelectContent>
    <SelectItem value="">All</SelectItem>
    <SelectItem value="public">Public</SelectItem>
    <SelectItem value="subscribers">Subscribers</SelectItem>
    <SelectItem value="paid">Paid</SelectItem>
  </SelectContent>
</Select>
```

Same checkbox-column + `BulkActionBar` pattern, with `actions` calling
`api.bulkTakedownContent`/`api.bulkRestoreContent` and labels "Take down"/"Restore". Same
`BlurFade` row-wrap caveat from Task 11 Step 4 applies here too.

- [ ] **Step 5: Verify**

Run: `npm run dev`, at `/content`: search by caption substring, filter by visibility, bulk
take-down with a reason, confirm posts flip and 404 for a user session if you have one open in
`test-frontend`.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 6: Commit**

```bash
git add admin-console/app/content/page.tsx
git commit -m "feat(admin-console): search, filters, and bulk takedown/restore on content list"
```

---

## Task 13: Creator detail — visual pass, live-status border-beam, Access tab copy

**Files:**
- Modify: `admin-console/app/creators/[id]/page.tsx`

**Interfaces:**
- Consumes: `BorderBeam` (Task 1).
- Produces: no changes to any of the four forms' props/state logic — only JSX/className, plus
  one copy change in `AccessForm`.

- [ ] **Step 1: Border-beam only while genuinely live**

In the "Live status" `Card` (around the existing `live?.call`/`live?.chat` block), wrap the
`Card` so `BorderBeam` only renders when there's an active call or chat:

```tsx
<Card className="relative overflow-hidden">
  {(live?.call || live?.chat) && <BorderBeam className="opacity-70" />}
  {/* existing CardHeader/CardContent unchanged */}
</Card>
```

- [ ] **Step 2: Clarify the Access tab's double-negative switch copy**

In `AccessForm`, the current label ("Currently: subscribers only / open") already states the
mode in plain language — the double-negative the handoff flagged is the *control's* framing
("subscribers only when ON" requires inverting in your head from "open" being the off-state of
a switch conceptually labeled around restriction). Fix by rewording the visible label from the
feature name alone to state what turning it on does:

```tsx
<Label htmlFor={`access-${f}`} className="text-sm font-medium capitalize">
  {f}
</Label>
<p className="text-xs text-muted-foreground">
  {draft[f] === "subscribers_only"
    ? "Restricted to subscribers"
    : "Open to everyone"}
</p>
```

(This replaces the existing "Currently: ..." line with the same information, worded as a
direct state description rather than a "currently" qualifier — small change, same underlying
`checked`/`onCheckedChange` logic, unchanged.)

- [ ] **Step 3: Visual pass on the rest of the page**

Apply the same `MagicCard`-wrapping treatment from Task 8 to the profile header card and the
earnings/wallet card (not the four tab forms — those already read as functional forms, and
DESIGN.md's own restraint principle argues against a hover-spotlight on every single card on a
dense detail page). Confirm the `Tabs`/`TabsList` pill styling (via Task 5's button-shape
change, if `TabsTrigger` is button-based) reads correctly.

- [ ] **Step 4: Verify — including accessibility**

Run: `npm run dev`, open a creator detail page, confirm: live-status border-beam appears only
during an actual live session (may require a real call/chat from `test-frontend` to observe,
or temporarily mock `live` state to check visually, then revert the mock); every `Label` still
has a matching `htmlFor`/`id`; every `Switch` still has an `aria-label` or associated `Label`.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 5: Commit**

```bash
git add admin-console/app/creators/[id]/page.tsx
git commit -m "design(admin-console): creator detail visual pass, live border-beam, clearer access copy"
```

---

## Task 14: Bypass numbers and audit log — visual pass only

**Files:**
- Modify: `admin-console/app/bypass-numbers/page.tsx`
- Modify: `admin-console/app/audit-log/page.tsx`

**Interfaces:**
- No new consumes/produces — pure markup/className pass, no new functionality (per spec: "no
  new functionality planned for these two in this project").

- [ ] **Step 1: Bypass numbers — apply `BlurFade` to rows, confirm pill buttons/badges read well**

Wrap each `TableRow` in `BlurFade` the same way as Task 11 (with the same table-nesting caveat
— verify, don't assume). No other structural change; Tasks 3-5's token/primitive changes
already reshape every `Button`/`Badge`/`Input`/`Card` on this page automatically.

- [ ] **Step 2: Audit log — same `BlurFade` row treatment**

Same pattern. The action-filter button row (`ACTIONS.map(...)`) already becomes pill-shaped via
Task 5 with no code change needed here.

- [ ] **Step 3: Verify both pages in both themes**

Run: `npm run dev`, visit `/bypass-numbers` and `/audit-log` in light and dark, confirm nothing
looks unstyled or broken.
Then: `npm run lint && npx tsc --noEmit && npm run build`

- [ ] **Step 4: Commit**

```bash
git add admin-console/app/bypass-numbers/page.tsx admin-console/app/audit-log/page.tsx
git commit -m "design(admin-console): visual pass on bypass numbers and audit log pages"
```

---

## Self-Review Notes (for the plan author, already applied above)

- **Spec coverage:** palette/type/shape (Tasks 3-5), shell/login (Tasks 6-7), dashboard
  overview+trends (Tasks 8-9), search/filter/bulk on both list pages (Tasks 11-12, sharing
  Task 10's `BulkActionBar`), creator detail visual pass + access-copy fix (Task 13),
  bypass-numbers/audit-log visual-only pass (Task 14). All "Frontend: page-by-page" spec
  bullets have a task.
- **Deliberate deviations from literal spec wording, called out explicitly in-task rather than
  silently:** Task 3 skips a literal 5px-base spacing-scale redefinition (practical effect
  already covered by Tailwind's existing scale); several tasks (6, 11, 12) flag "confirm the
  installed component's actual API before finalizing" for third-party pieces (Magic UI,
  shadcn sidebar internals) not read line-by-line while writing this plan — that's an honest
  boundary, not a placeholder, since the exact installed source only exists after Task 1 runs.
- **Type/shape consistency:** `BulkResult` (Task 2) is the same shape produced by the backend
  plan's Tasks 3-4 and consumed identically by `BulkActionBar` (Task 10) in both Task 11 and
  Task 12 — one shape, one component, two call sites.
