# Handoff — S3 profile-photo upload hangs on Android — RESOLVED 2026-09-14

**Root cause found and fixed** in a follow-up session, same day. Root cause was **not**
the emulator, not the backend, not S3 credentials, not the checksum query param on the
presigned URL (all suspected/considered and ruled out) — it was a genuine bug in
`MediaUploader._putOnce` (`frontend/lib/core/network/media_uploader.dart`), reproducible
with zero Flutter/Android/network involved, on the host, with plain `dart:async`:

`http.StreamedRequest.sink` is backed by a `StreamController(sync: true)`. The code pumped
the file into it manually — `stream.listen(sink.add, onError: sink.addError, onDone:
sink.close, cancelOnError: true)` — instead of `sink.addStream(stream)`. Before that sink
has its first listener (which only happens once `http.Client.send()` gets far enough to
start writing the body), a synchronous controller reliably buffers `add()` calls made early,
but silently drops a `close()` made the same way — the bytes still arrive once a listener
attaches, but the done/close signal never does. The request body therefore never formally
ends: the server (S3) already has every byte and, for a PUT, already durably wrote the
object, but keeps the connection open waiting for the body to terminate, so the response
never comes back and `_http.send(request)` never resolves — hence the "object lands, app
hangs forever" symptom, matching every observation below exactly. Confirmed multiple ways,
weakest to strongest: isolated in bare `dart:async` with a `StreamController(sync: true)`
stand-in (10-line repro, no dependencies) → reproduced against the real presigned S3 URL
via a standalone Dart script on the host (hung, `onDone` never fired even though all bytes
were forwarded) → fixed by switching to `sink.addStream(stream).whenComplete(sink.close)`
(same script then completed in <1s, 200 OK) → re-verified by importing and calling the
*actual* shipped `MediaUploader` class via `flutter test` against a fresh real presigned
URL (619ms, followed by a real `/confirm` call flipping the row to `uploaded`). `flutter
analyze` and the existing `create_post_upload_test.dart` suite are clean after the fix.

This wasn't emulator/network-specific — it would eventually have bitten a real device too,
just possibly more often given a slower connection makes the same-microtask race less
reliable in the app's favor. `MediaUploader` is the one shared upload path for every kind
(profile/cover photo, content, chat attachments, voice samples), so this single fix covers
all of them, not just profile photos.

The **90s timeout added in the previous session is still in place** and is still a
legitimate defensive improvement on its own merits (a slow/lossy connection can still lose
a response after S3 got the bytes) — it's just no longer covering for this bug, since this
bug is now actually fixed rather than papered over.

Original handoff below, preserved for the investigation trail:

---

Last updated: 2026-09-14. This file is meant to be read cold, in a fresh session with no
prior context. The previous session ran out of runway mid-investigation — a real bug is
confirmed and partially characterized, but the root cause is still open. A defensive timeout
was added, and **the user correctly pushed back that this is error-handling, not a fix** —
that pushback is unresolved and should shape how you continue, not be treated as done.

## What shipped this session (all verified, all separate from the open bug below)

Implemented directly (no subagent dispatch — see `feedback_avoid_subagents` memory), all with
green tests, on `main`, **nothing committed** — see "Git state" below.

1. **Backend: call history** — `GET /api/calls`, `GET /api/calls/{id}`
   (`backend/src/{routes,controllers,services}/calls*`). Mirrors `chatService`'s thread-list
   shape/pagination exactly. 9 new tests, `tests/callHistory.test.js`.
2. **Mobile: call history screen** — `CallRepository.history()/.call()`, `CallHistoryController`,
   `CallHistoryView` (native-dialer style: direction arrows, red for missed), reachable from
   Profile → Call history. `AppConfig.callHistoryEndpointExists` flipped to `true`.
3. **Mobile: time-of-day pricing schedule editor** on the creator's Rates & access screen
   (`pricing_view.dart`) — wires the already-existing `PATCH /api/provider/me/pricing-schedule`
   (added in an earlier session) that the app had never actually called.
4. **Profile photos, closing a real gap**: only `service_provider` accounts had a photo field
   (`ServiceProviderProfile.profilePhotoId`) — plain `user` accounts had *none*. Added:
   - `User.profilePhotoId` (backend model) + `PATCH /api/auth/me` (account-level photo, any role).
   - `chatService`/`callHistoryService` peer-photo resolution now falls back to the account-level
     photo when there's no creator profile — this was silently broken for chat too, not just calls.
   - Mobile: `CompleteProfileView` (onboarding) gained a photo picker, uploaded right after
     signup completes (has to be after — a media upload needs an owner that doesn't exist yet
     during signup). For a creator it also mirrors into the public
     `ServiceProviderProfile.profilePhotoId`.
   - Mobile: `ProfileTab` now renders the real photo (`RemoteImage`) instead of only ever
     showing initials.
   - Admin console: new `CreatorAvatar` component, wired into the creators list + detail page —
     turns out the backend already returned `profilePhotoId` and an admin-scoped `view-url`
     resolver already existed (used for voice samples); the avatar just was never rendered.
5. **Real bug fixed, unrelated to the open one below**: `frontend/android/app/build.gradle` had
   a comment explaining `minSdkVersion` must be pinned to `21` (Flutter's own default is 19,
   `flutter_webrtc` requires 21) — but the code still read `flutter.minSdkVersion`, silently
   contradicting its own comment. Fixed to a literal `minSdkVersion 21`. This was a real,
   pre-existing latent bug that had just never been hit because nobody had built this Android
   target with this Flutter/Gradle combination before.
6. **Toolchain set up from scratch** (none of this existed before this session):
   - Flutter SDK cloned to `~/development/flutter`, **on the `3.16.9` tag** (matching the
     project's own pinned target — see `pubspec.yaml`'s "Flutter 3.16 / Dart 3.2.0
     compatibility" comments on `win32`/`flutter_webrtc`/etc.). **Do not `flutter upgrade`** —
     the very first attempt used latest stable (3.47.4) and it broke `win32 5.2.0` with a
     `dart:typed_data` API mismatch (`UnmodifiableUint8ListView` not found). Add
     `export PATH="$HOME/development/flutter/bin:$PATH"` to use it.
   - Android SDK (`~/Android/sdk`) extended with platform 36, build-tools 28.0.3, NDK
     28.2.13676358 (all via `sdkmanager`, though see the perf note below — the NDK was actually
     installed by downloading the zip directly with `curl` and extracting it by hand into
     `~/Android/sdk/ndk/28.2.13676358/`, because `sdkmanager`'s own downloader was measured at
     roughly 10-50x slower than a raw `curl` to the same URL for no clear reason — if you need
     another SDK component and it's crawling, don't wait it out, `curl` it directly).
   - `frontend/android/{settings.gradle,gradle/wrapper/gradle-wrapper.properties}` bumped to
     Gradle 8.14 / AGP 8.12.0 / Kotlin 2.2.20 — the versions this Flutter build actually demands
     (each was discovered one `BUILD FAILED` at a time; don't be surprised if a slightly
     different Flutter/Gradle pairing wants different exact numbers).
   - An existing Android emulator AVD was found at `~/.config/.android/avd/anistream_test.avd`
     (API 34, x86_64, from unrelated prior work on a different app — **not created this
     session**). Booting it requires `ANDROID_AVD_HOME=~/.config/.android/avd` since that isn't
     the default AVD path. Launch with a visible window (not `-no-window` — the user is on a
     real Wayland desktop, `DISPLAY=:0`, and wants to watch):
     ```
     ANDROID_AVD_HOME=~/.config/.android/avd DISPLAY=:0 \
       ~/Android/sdk/emulator/emulator -avd anistream_test -no-audio -gpu swiftshader_indirect
     ```

**Verification for everything in 1-5**: backend `npm test` 666/666, `npm run lint` clean.
Admin-console `npm run lint` / `npx tsc --noEmit` / `npm run build` all clean. Mobile
`flutter analyze lib/` — 0 errors, 0 warnings (only pre-existing style infos). None of that
required the emulator; it's static/unit-level. The **emulator was only needed for #6 and for
manually testing the S3 upload path below**, which is where things went sideways.

## The open bug: profile-photo upload hangs, root cause not found

### What's confirmed true

- The **presign step** (`POST /api/media/upload-url`) always works — instant, correct Media
  row created (right `kind`, `s3Key`, `mimeType`, `sizeBytes`).
- The **PUT to S3 itself completes and the object lands** — verified directly with
  `objectExists()` from `backend/src/services/storage/providers/s3.js` against the real bucket,
  **on two separate upload attempts**, both confirmed present in S3 by key.
- The **confirm endpoint** (`POST /api/media/{id}/confirm`) works fine and fast (0.4s) when
  called directly with `curl` from the host, using a hand-signed JWT for the test account.
- The app's own `Media` row for both attempts **stays `pending` forever** — the app never
  reaches the point of calling confirm (or the confirm call itself never returns to the app),
  and the UI sits on "Uploading…" indefinitely with **zero error, zero snackbar, zero timeout
  firing** — even the 90s timeout added this session (see below) did not visibly trip after
  260+ seconds on the second attempt, well past even three retries' worth of budget
  (~275s worst case across `MediaUploader`'s existing 2-retry backoff policy).
- Raw host networking is fast and fine: `curl` to Google's servers measured 5-9 MB/s sustained.
  `adb shell ping 8.8.8.8` from *inside* the emulator: ~65ms, 0% loss — so the emulator's virtual
  network is not obviously broken for small packets either.

### What this rules out

- Not a presign/backend bug — every backend piece was independently verified working via
  direct `curl`/script calls, bypassing the app entirely.
- Not "the S3 credentials are wrong" or "the bucket is unreachable" — the bytes provably arrive.
- Probably not simple network unavailability — ping and small-request round trips both work.

### What's still genuinely open (start here)

1. **The 90s timeout added this session (`MediaUploader._putOnce`, wraps
   `_http.send(request)` in `.timeout(ApiConstants.uploadTimeout)`) does not appear to have
   actually fired.** This was the last thing observed before the session ended — at 261s
   elapsed (test #2), the app was still silently "Uploading…" with the Media row still
   `pending` and no error surfaced. Either:
   - the timeout genuinely isn't wiring up right (worth adding a `debugPrint` right before and
     right after the `.timeout(...)` call to prove whether it's even being reached / whether the
     `TimeoutException` branch runs), or
   - it *did* fire and enter the retry loop, and each retry is *also* independently taking this
     long for the same underlying reason, which would only prove the timeout works while still
     leaving the real question open.
   **This needs to be re-verified before building anything else on top of it** — don't assume
   the timeout commit from this session is correct just because it compiles and looks right;
   the live evidence so far says it didn't visibly do anything.
2. **The user's own instinct, unresolved**: "network is robust... just don't handle the issue,
   fix it." Meaning: don't paper over a hang with a timeout — find out *why S3's response never
   reaches the app* when the object demonstrably already landed. The timeout is a legitimate
   defensive improvement regardless (no network call anywhere should be allowed to hang
   forever with zero user feedback — that part stands on its own merits), but it is explicitly
   **not** the fix the user asked for, and shouldn't be presented as one.
3. **Untested hypothesis, most likely candidate**: this may be specific to the Android
   emulator's default SLIRP-based virtual networking, which has a known reputation for poor,
   sometimes pathologically bad throughput/reliability on **larger, sustained HTTP request
   bodies** (as opposed to small JSON POSTs, which this session watched complete instantly via
   `ApiLogger`'s request/response log lines — only the raw multi-hundred-KB PUT ever stalled).
   This has *not* been confirmed. The fastest way to confirm or kill this hypothesis:
   - Retry the exact same flow with a **tiny image (a few KB, not the ~818KB test PNG used this
     session)**. If a tiny file uploads instantly and a large one reliably hangs, that's strong
     evidence for an emulator-networking/throughput explanation rather than a protocol bug —
     and if so, the next question is whether this reproduces on a **real device** at all (it
     may be purely an emulator artifact that doesn't matter for the shipped app), or whether
     `MediaUploader`'s specific `http.StreamedRequest` + manual stream-pump pattern
     (`frontend/lib/core/network/media_uploader.dart`, `_putOnce`) has a real bug that would
     also bite on a slow real connection (a bad public wifi, a train, etc.) — which absolutely
     would matter.
   - If a tiny file *also* hangs, that rules out "it's just throughput" and points at something
     structural in the PUT itself — re-read `_putOnce`'s manual stream pump (the
     `unawaited(stream.listen(...).asFuture<void>().catchError((_) {}))` block feeding
     `request.sink`) with fresh eyes; that pattern is unusual enough to deserve real scrutiny
     rather than being assumed correct because it's already there.
4. Not yet tried at all: capturing a packet trace (`adb shell` doesn't have `tcpdump` on this
   AVD image by default — check `toybox --help` inside the emulator, or route the emulator's
   traffic through a proxy on the host, e.g. mitmproxy, and check whether the PUT's response
   headers/body ever actually arrive at the client versus never being sent by S3 at all despite
   the object landing (that would be a genuinely strange S3 behavior worth confirming either
   way rather than assumed).

### Test fixtures currently in the shared dev database — clean up or keep, your call

- **Bypass number** `+919000000199` / code `135790` / role `service_provider`, in
  `BypassNumber` collection — created this session purely to get past OTP without real SMS.
  Using it auto-provisions the account immediately (bypass numbers skip `CompleteProfileView`
  entirely — the OTP-verify step itself auto-creates the account for a known bypass number, by
  design, so an App Store reviewer never has to fill in a signup form). This means **the bypass
  flow cannot be used to test the new onboarding photo picker specifically** — that gap was
  never actually exercised through the UI this session, only through the equivalent "Edit
  profile" flow, which uploads through the exact same `UploadService`/`MediaUploader` code.
- **Test account** "S3 Test Creator", `user._id = 6aa7d065e6f8e37cd5563d7a`, phone
  `+919000000199`, role `service_provider`, created via the bypass number above.
- Two orphaned `pending` `Media` rows for that account (`6aa7d115e6f8e37cd5563d7e` and
  `6aa7d2c2e6f8e37cd5563d7f`), both with objects that actually exist in S3 despite the row
  saying `pending` — exactly the symptom under investigation. Worth leaving in place until the
  bug is understood, as living repro evidence, rather than cleaning up prematurely.

## Environment state, live right now (do not need to re-set-up)

- **Emulator running**, visible window, PID `360059` (may have changed if the machine's been
  used since — check `ps aux | grep qemu`), device id `emulator-5554`.
- **`flutter run -d emulator-5554 --debug` running**, PID `369172`, log at
  `/tmp/claude-1000/-home-beyonder-builds-fidha-dating-app/7e7dc7fd-dab3-4b40-9491-bfc34445f663/scratchpad/flutter_run4.log`.
  That scratchpad directory is this session's, and **may not exist / may not be reusable in a
  fresh session** — if it's gone, just relaunch: it rebuilds fast now (SDK components and
  Gradle caches are warm).
- **A backend is running on port 5000** — this is the **user's own**, started outside this
  session (in their own terminal/editor), already confirmed to be running current code
  (`git status` — everything is uncommitted working-tree state, so "current code" just means
  "whatever's on disk right now"). Don't assume it auto-reloads on file changes — check whether
  it's running via `nodemon` or plain `node` before assuming an edit took effect.
- `frontend/lib/core/constants/api_constants.dart`'s `baseUrl` is **currently pointed at
  `http://10.0.2.2:5000`** (the emulator's alias for the host's localhost) **for this manual
  testing** — the real production line (`https://fidha-dating-app.onrender.com`) is commented
  out directly above it. **Revert this before committing anything** — it's flagged `TEMP` in a
  comment right there.

## Git state

Nothing from this session is committed. `git status --short` at the repo root shows every
file touched across backend/admin-console/frontend, all as working-tree modifications, plus a
handful of new untracked files (`calls.controller.js`, `calls.route.js`,
`callHistoryService.js`, `CreatorAvatar.tsx`, the three new `call_history_*.dart` files, this
handoff). Recommend reviewing and committing the *verified* work (items 1-6 above) separately
from — and before — continuing to chase the upload bug, so the working tree isn't a mix of
"known good" and "mid-debugging" changes. `frontend/BACKEND_REQUIREMENTS.md`'s Gap 10 entry
was also updated to mark call history resolved — small, unrelated to the bug, fine to land with
the rest.

## If you're starting fresh from here

1. Read this file fully.
2. Decide first: commit the verified work (1-6), or keep it staged alongside the bug hunt?
   Recommend committing it — none of it depends on the open bug, and it's fully verified.
3. Re-confirm the emulator/flutter run/backend-on-5000 are still alive (`ps aux`, `lsof -i :5000`)
   before assuming any of the "environment state" section above is still accurate.
4. Start at "What's still genuinely open," item 1 — verify whether the timeout fix actually
   fires at all before doing anything else. That's the fastest way to know whether you're
   looking at "the fix works but the retry policy is just also slow" versus "the fix silently
   doesn't work," and it changes what to try next.
5. Don't re-relitigate what's already confirmed true above (presign, confirm, raw networking,
   the object landing in S3) — re-derive only if something contradicts it.
