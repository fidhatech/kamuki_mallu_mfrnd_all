# Handoff — admin-console UI/UX redesign

Last updated: 2026-09-13.

## The task

Revamp the complete UI/UX and visual theme of `admin-console/` (the Fidha admin
dashboard) using:

1. The **`frontend-design:frontend-design`** skill for design judgment and process.
2. The design system documented in **`.claude/DESIGN.md`**, as the source of truth for
   colors, type, spacing, radius, elevation, and component shapes.
3. The **Magic UI MCP server** (`magicui`, just added to `.mcp.json` alongside the
   existing `shadcn` MCP — restart Claude Code to pick it up) for animated/polished
   component primitives where they fit.

This is a **visual and UX pass, not a functional rewrite**. Every page's data-fetching,
mutation, pagination, and auth logic should come out unchanged — only how it looks and
how it's laid out should change. Read `admin-console/README.md` for what each page does
functionally before touching it.

## ⚠️ Read this first: DESIGN.md is a marketing-site system, not a dashboard system

`.claude/DESIGN.md` documents **Framer's marketing homepage** — a near-black canvas,
110px display headlines in GT Walsheim with extreme negative letter-spacing, white pill
CTAs, and (its signature move) oversized **gradient spotlight cards** (violet/magenta/
orange atmosphere panels) dropped into card grids as "living showcase tiles."

None of that transplants literally onto an admin dashboard with data tables, forms, a
sidebar, and dense stat tiles. Before implementing anything, **brainstorm the
translation** (the frontend-design skill's own process expects this — don't skip its
brainstorming step):

- Which parts of DESIGN.md's *system* (the token values: colors, radius scale, spacing
  scale, elevation levels, type hierarchy, button/input/card shapes) genuinely apply to a
  dashboard, versus which parts are *marketing-page-specific* (110px poster headlines,
  gradient spotlight cards, pill-shaped nav) and need a dashboard-appropriate
  reinterpretation or should be left out entirely.
- A plausible direction: adopt the dark-canvas-first palette, the surface-lift hierarchy
  (canvas → surface-1 → surface-2), the pill-button vocabulary for actions, and the
  restrained "one chromatic accent" discipline — but replace 110px display type with
  something dashboard-scaled, and reserve any gradient-card treatment for at most one or
  two genuinely special surfaces (e.g. a single hero stat, not every stat tile), if at
  all.
- Whatever direction you land on, it needs a **light theme too** — DESIGN.md documents
  dark-only (Framer's marketing site ships no light mode), but this admin console just
  had light/dark wired up via `next-themes` (see below) and losing that would be a
  regression the last review would have flagged.

## Where the project actually stands

`admin-console/` (Next.js 16, React 19, shadcn/ui `base-nova` style + `@base-ui/react`
primitives) is **functionally complete** — login, sidebar shell, dashboard, creators
list/detail (with live call/chat status, earnings/wallet, and pricing/access/
availability/profile override forms), content moderation, bypass-number CRUD, and audit
log all work against the real backend. `npm run lint`, `npx tsc --noEmit`, and
`npm run build` are all clean as of the latest commit.

**Visually, it is unfinished and inconsistent.** Only the login page (`AuthGate.tsx`) and
the theme tokens (`app/globals.css`) got an actual design pass (Task 4, a "Station"
direction: cool paper/slate-navy, red strictly reserved for destructive actions, amber as
the one signal color, an IBM Plex type superfamily). Every other page — the sidebar shell,
dashboard stat grid, creators list/detail, content list, bypass numbers, audit log — was
built with plain out-of-the-box shadcn styling and no deliberate visual design work. That
inconsistency (one polished login screen bolted onto an otherwise-default admin tool) is
exactly what this task is for.

Dark mode is wired up (`next-themes`, toggle in the sidebar header) and both themes have
had at least one contrast pass (WCAG-checked token values in `globals.css`) — preserve
that working toggle; don't reintroduce the "theme exists but is unreachable" bug that had
to be fixed last time.

## Files you'll touch

- `admin-console/app/globals.css` — theme tokens (the `:root` and `.dark` blocks). This is
  where the new design system's palette/type/radius decisions actually land, using
  shadcn's existing CSS-variable names (`--background`, `--foreground`, `--primary`,
  etc.) so every component inherits automatically.
- `admin-console/app/layout.tsx` — fonts (currently IBM Plex Sans/Sans Condensed/Mono via
  `next/font/google`) and the `ThemeProvider`/`Toaster` wiring.
- `admin-console/components/AppShell.tsx` — the sidebar nav, header bar, theme toggle,
  user menu. This is the shell every page lives inside; get it right once.
- `admin-console/components/AuthGate.tsx` — the existing "Station" login page. Decide
  explicitly whether the new direction keeps, evolves, or replaces this.
- `admin-console/components/AuthedShell.tsx` — thin auth-guard wrapper, unlikely to need
  visual changes (it renders `AuthGate` or `AppShell`).
- `admin-console/app/page.tsx` (dashboard), `admin-console/app/creators/page.tsx` (list),
  `admin-console/app/creators/[id]/page.tsx` (detail — the largest page: profile card,
  live-status card, earnings/wallet card, and four tabbed override forms),
  `admin-console/app/content/page.tsx`, `admin-console/app/bypass-numbers/page.tsx`,
  `admin-console/app/audit-log/page.tsx` — every page's markup/className layer.
- `admin-console/components/ui/*` — the shadcn primitives (button, card, table, badge,
  dialog, tabs, switch, sidebar, etc.). Some visual decisions belong here (so they apply
  everywhere at once) rather than repeated per-page.

## Tools available

- **`frontend-design:frontend-design` skill** — invoke it for the design process itself
  (it has its own brainstorming/iteration expectations; don't shortcut to code).
- **Magic UI MCP** (`magicui` in `.mcp.json`, needs a restart to load) — use its tools to
  browse/fetch polished component patterns (animated elements, more expressive cards,
  etc.) where they'd genuinely improve the admin tool, not as decoration for its own sake.
  An admin console for moderation and money still needs to read as precise and trustworthy
  — match Task 4's own instinct on this ("should feel precise and trustworthy, not
  playful") unless the new design direction deliberately argues otherwise.
- **shadcn MCP** (already configured) — for component source/usage lookups, same as last
  session. The installed components are `base-nova` style; check actual installed source
  under `components/ui/` before assuming a prop API from memory.

## Constraints to preserve (don't regress these)

- **Next.js 16 / React 19** — not the Next.js most training data knows. Read
  `admin-console/node_modules/next/dist/docs/` before writing App Router patterns you're
  not certain are current (see `admin-console/AGENTS.md`).
- **No Jest suite for this project.** Verification is `npm run lint`, `npx tsc --noEmit`,
  `npm run build`, and manual/browser checks — same as every prior task here.
- **Cursor pagination stays cursor pagination.** `/creators` and `/content` have a
  "Load more" pattern reading `nextCursor` — don't regress to offset paging or drop it
  while restyling those lists.
- **The override forms' dirty-field-tracking behavior stays.** Each of the four tabs on
  the creator detail page (pricing/access/availability/profile) only sends fields the
  admin actually changed. This is functional logic living alongside JSX you'll be
  restyling — don't simplify it away.
- **Accessibility**: the last review found and fixed missing `htmlFor`/`id`
  label-association and unlabeled `Switch` controls. If you touch those forms, keep the
  associations (or improve them further) — don't reintroduce the gap.
- **Session handling**: `AuthedShell` re-validates the token via `GET /api/auth/me` on
  mount and signs out on failure. Don't remove this while restyling the shell.

## Known, deliberately-deferred items (fair game to fix as part of this pass, not required)

- The sidebar's collapsed/expanded state resets on every route navigation (the
  `SidebarProvider` remounts per page). A redesign that changes the shell is a natural
  place to fix this if it's convenient.
- Saving one override tab (e.g. Pricing) reloads the creator detail and silently resets
  the other three tabs' unsaved drafts. Worth a comment or a fix if you're touching that
  component anyway.
- The Access tab's "subscribers only when on" `Switch` requires reasoning about a double
  negative; a clearer control (even within the same `Switch`-based approach) would help.

## Also still outstanding (unrelated to this task, don't block on it)

A **live end-to-end verification** against a running backend (real admin login, real
suspend/restore/override/takedown against seeded data) has never been run for
`admin-console` — every check so far has been static (lint/tsc/build/route-boot). Worth
doing once this redesign lands, using the script in `admin-console/README.md`, but it's a
separate concern from the visual work here.

## Working agreement, carried forward from this project

- TDD doesn't apply to this task (no test suite for the frontend) — but the verification
  bar (`npm run lint && npx tsc --noEmit && npm run build`) still applies before calling
  anything done, plus an actual look at the rendered pages (dev server + browser/headless
  check), in both light and dark.
- Commit per logical step, not one giant commit — this repo's convention throughout has
  been small, well-described commits (see `git log` in `admin-console/` for the pattern).
- This session's own preference, stated when this same work was done: **work directly on
  main**, no worktree. Carry that forward unless you have reason to ask again.
- If the scope turns out large enough to warrant it, the `superpowers:brainstorming` →
  `superpowers:writing-plans` → `superpowers:subagent-driven-development` pipeline is what
  built the rest of `admin-console/` — reuse it if a fresh session wants that level of
  process; a pure visual restyle of already-working pages may not need the full plan/task/
  review ceremony that new functionality did.

## Current git state

HEAD at the time of this handoff: `1e90e14` (`fix(admin-console): address findings from
the consolidated review`). Everything in `admin-console/` up to and including that commit
is the functional baseline this redesign builds on top of.
