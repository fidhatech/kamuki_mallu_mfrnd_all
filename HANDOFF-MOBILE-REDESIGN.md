# Handoff — mobile app redesign (in progress) + admin console revamp (done)

Last updated: 2026-09-30. Meant to be read cold, in a fresh session with no prior context.

## State: everything committed and pushed, redesign is mid-way

Nothing is uncommitted except the three older `HANDOFF-*.md` notes (not part of this work).
Backend changes are deployed (CI/CD deploys on every push to `main`; last run succeeded).

```
df8eaca feat(app): redesign the mobile app on the admin console's design system
888458d chore(admin-console): rename the console to Mallu Frnd
2d40da0 feat(availability): let creators take audio and video calls independently
a1b060e feat(admin-console): Malli Frnd brand, redesigned pages, and a cookie session ...
e42269b feat(auth): exact admin sign-in errors, a login throttle, and an HttpOnly session cookie
```

Checks at that point: backend 884/884 tests, `npx eslint src tests` clean; admin-console
`npx eslint .` + `npx tsc --noEmit` clean; frontend `flutter analyze lib` has no errors or
warnings (only ~260 pre-existing `withOpacity` / `prefer_const` infos).

## How the user wants to work (read this first)

- **One mobile screen at a time**, installed on their phone for review after each. Not a batch
  of parallel agents (also a saved memory: implement directly in-session).
- **Design direction, in their words:** "minimal and modern and sleek with clean and
  professional look", "less content more animations and modern sleek artifacts". Cut copy
  hard; one short serif title per screen; motion carries the personality.
- They rejected the **ripple/heartbeat rings** ("looking ugly in mobile") — replaced by the
  orbiting mark. Don't bring ripples back.
- They called out a jargon line ("callers may still see both call types") as unprofessional.
  Such lines usually mean a real backend gap — fix the gap (that's what 2d40da0 was), don't
  just delete the warning.
- Use the `/frontend-design:frontend-design` skill for each screen. "Magic UI components" on
  mobile means the Flutter ports in `frontend/lib/core/motion/` (Magic UI itself is React-only).
- Product name in the **app is "MalluFriend"** (user chose to keep it). The **admin console
  says "Mallu Frnd"**. The logo artwork itself reads "Malli Frnd" (baked into the image).
- Tokens are tight — keep replies short. Don't message other Claude sessions (user asked to stop).
- Commit/push only when asked. Commit bodies follow the global CLAUDE.md story format.

## Environment gotchas

- **Flutter:** `~/development/flutter` is now **3.47.5** (replaced this session; old 3.16.9 kept
  at `~/development/flutter-3.16.9-backup`, deletable once the user says so). PATH `flutter`
  works. The project needs Flutter >= 3.44.
- **Test phone:** OPPO CPH2491, `adb -s 9XTORCROHQQ8696D`, package `com.example.fidha_dating_app`.
- **App API:** `frontend/lib/core/constants/api_constants.dart` → `https://13-207-173-124.sslip.io`
  (AWS prod). The old Render URL is dead; user said AWS only.
- **Screenshots are blocked** (FLAG_SECURE in `MainActivity.kt`). For review builds:

```bash
cd frontend
flutter build apk --release -PallowScreenshots=true      # review build (adb screencap works)
adb -s 9XTORCROHQQ8696D install -r build/app/outputs/flutter-apk/app-release.apk
adb -s 9XTORCROHQQ8696D shell am force-stop com.example.fidha_dating_app
adb -s 9XTORCROHQQ8696D shell monkey -p com.example.fidha_dating_app -c android.intent.category.LAUNCHER 1
adb -s 9XTORCROHQQ8696D exec-out screencap -p > shot.png
```

  A plain `flutter build apk --release` is the protected build. **The phone currently has the
  review (unprotected) build** — install a protected one when the user is done reviewing.
- The user is signed in on the phone as a **creator** ("Female Test"), so the app opens on Studio.
  Signing out lands on the phone step; sending a real OTP needs a real number (or a bypass
  number from the admin console).

## Mobile design system (what exists now)

- `lib/core/theme/app_colors.dart` — the admin console's oklch tokens as hex. Old names kept so
  every screen picked it up: `rose` #D4164F (pressable, white text AA), `brand` #F2275F (glyphs /
  glow only), `violet` = silhouette ink #190A12, `plum` = deep rose, `coral` = deeper rose step,
  `accent` rose wash + `roseText`, `error` brick #B52300 (**red is reserved** for destructive),
  `success` green (**green means live**).
- `lib/core/theme/app_text_styles.dart` — Source Serif 4 (display/heading), IBM Plex Sans (UI,
  also the theme default), Plex Mono via `AppTextStyles.figure` (numbers). Fonts are bundled in
  `frontend/assets/fonts` and declared in `pubspec.yaml`.
- `lib/core/widgets/brand_logo.dart` — real emblem (`assets/brand/mark-light.png` /
  `mark-dark.png`, same cut-outs as `admin-console/public/brand`); `onBrand:` puts it on a paper disc.
- `lib/core/widgets/gradient_button.dart` — primary button, press-in + periodic shimmer sweep.
- `lib/core/widgets/otp_code_field.dart` — staggered boxes, digit pop, caret, shake + haptic on error.
- Motion kit `lib/core/motion/`: `blur_fade.dart` (entrance), `particles.dart` (drifting petals,
  used on the splash backdrop), `orbit.dart` (`OrbitingMark`: call/chat/heart chips orbiting the
  logo with depth — sign-in + splash), `count_up.dart` (number ticker, en_IN grouping),
  `fade_through.dart` (global route transition, registered on `GetMaterialApp.customTransition`).
  Every one stands still under Android "remove animations".
- Launcher icon: adaptive (`res/mipmap-anydpi-v26/ic_launcher.xml` + foreground/background/
  monochrome PNGs); notifications use `@mipmap/ic_launcher_monochrome`. Source SVG is the admin
  favicon `admin-console/app/icon.svg`.

## Mobile screens: done vs to do

Done (redesigned + seen on the phone): **splash**, **phone sign-in**, **Studio**
(`creator_console/console_view.dart`: live pill, count-up balance card with by-source split bar
and subscriber chip, Audio/Video/Chat toggle tiles, 2-col action grid), **bottom nav**
(`home/widgets/app_bottom_nav.dart`: all labels + sliding indicator).

Moved onto the shared `views/auth/widgets/auth_scaffold.dart` but **not yet seen on the phone**:
OTP, complete profile, onboarding DOB / photo / pricing / availability.

Only re-coloured by the tokens (no layout/motion pass yet) — suggested order, creator side first
since that's who's signed in: Social (`home/tabs/social_tab.dart`), Chat inbox + thread,
Earnings, Profile tab, then Studio sub-pages (edit profile, pricing, subscribers, verification,
withdraw, create post), then the user side (discovery + creator card, creator profile, feed,
wallet/top-up, subscriptions), then call screens. `grep -rn withOpacity lib` marks untouched code.

## Admin console (done this session, shipped)

Redesigned every page on the "Jasmine" system (`admin-console/app/globals.css`): brand logo +
favicon, rose/ink palette, Magic UI components (ripple/particles on sign-in, flickering grid on
the dashboard hero, magic-card, lens, android mockup, border-beam, number-ticker). Shared
pieces: `components/StatusTabs.tsx`, `ChoiceTiles.tsx`, `Podium.tsx`, `SearchInput.tsx`,
`lib/pageCache.ts` (per-tab stale-while-revalidate cache so page switches don't blink),
`lib/format.ts` (`formatMinor`, en-IN grouping everywhere). Deployed on Vercel
(`fidha-admin-console.vercel.app`).

Session: the console calls the API **through its own `/api` rewrite** (`next.config.ts`,
target = `NEXT_PUBLIC_API_BASE_URL`) and authenticates with the backend's **HttpOnly
`fidha_admin_session` cookie** — no token in browser storage. Admin sign-in returns exact error
codes (NO_ACCOUNT, WRONG_PASSWORD with attempts left, TOO_MANY_ATTEMPTS, …) guarded by an
in-memory throttle (5 wrong passwords/email, 20 failures/IP per 15 min — single-instance only,
marked to move to Redis). The real admin email in prod is **admin@example.com**.

## Backend (done this session, shipped)

- Admin auth: codes + throttle + cookie (`services/authService.js`, `utils/authCookie.js`,
  `POST /api/auth/logout`, `middlewares/auth.js` reads Bearer first, then the cookie).
- Availability split: `availability.acceptingAudioCalls` / `acceptingVideoCalls` (no schema
  default on purpose — see `utils/availability.js`), `acceptingCalls` kept as derived "either";
  `accessService` checks the per-type flag; `migrateCallAvailability` runs at startup.
  The admin console's creator page still only offers the combined "Accepting calls" override
  (it sets both) — a per-type admin toggle is an easy follow-up if wanted.

## Open items

1. Install the protected build on the phone once review is done.
2. Walk the OTP + onboarding screens on the device (needs a bypass number or real OTP).
3. Continue the one-screen-at-a-time redesign (list above).
4. `~/development/flutter-3.16.9-backup` can be deleted when the user confirms.
