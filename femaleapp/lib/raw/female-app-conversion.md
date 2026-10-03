# Female App Conversion — "M FRND HOST"

The Flutter app in `frontend/` is split into **two separate apps** that share one backend:

| | Male app (the original project) | Female app (this copy) |
|---|---|---|
| App name | MalluFriend | **M FRND HOST** |
| Logo | `assets/logo/app_logo.jpeg` | **`assets/logo/female_logo.jpeg`** |
| Who can join | **anyone** — signup still asks Male / Female | **females only** — no gender question, female is auto-selected and locked |
| Backend role | always `user` (spends coins), whichever gender is picked | always **`service_provider`** (host/creator, earns coins) |
| Home shell | discovery of women's (host) profiles, feed, wallet | creator Studio / console, earnings, withdrawals |

This file covers **only** turning a **copy** of the project into the female app. The male
app is changed separately in the original project. Section 9 describes it for reference
only. **Do not apply section 9 in this copy.**

> Hand this file to an AI assistant or a developer working in the copied project. Do the
> sections in order. Each one names the exact file and what to change.

---

## 0. How gender works today (read this first)

- Signup asks **one question**: Male or Female (`lib/views/auth/complete_profile_view.dart`).
- The copy was taken **after** the male app was changed, so
  `AuthConstants.roleForGender()` (`lib/core/constants/auth_constants.dart`) currently
  returns `user` for **both** genders. **In this copy, change it to always return
  `roleServiceProvider`** (section 5). Otherwise every female signup becomes a member.
- `OtpController.completeSignup()` (`lib/controllers/otp_controller.dart`) sends the
  **role** to `/api/auth/signup/complete`, then writes the **gender** to the creator profile
  with `PATCH /api/provider/me`.
- An existing number skips signup completely: `OtpController.verify()` signs it straight
  in with whatever role it already has. **This is the gap both apps must close.** Without a
  check, an existing member (`user`) account from the male app can sign in to the female
  app.
- The creator profile editor also has a Woman/Man picker
  (`lib/views/creator_console/edit_profile_view.dart`).

So in the female app, the whole flow is: **gender is always `female`, the role is always
`service_provider`, and any account that is not a `service_provider` is refused.**

---

## 1. Copy the project — already done

The copy already exists at `femaleapp/` in the same git repo, next to `frontend/` (the
male app). It was copied without `build/`, `.dart_tool/`, `ios/Pods` or
`android/.gradle`. Get it ready with:

```bash
cd femaleapp
flutter pub get
cd ios && pod install && cd ..
```

Only edit files inside `femaleapp/`. **Never edit `frontend/`** — that's the male app.

Keep the backend URL (`lib/core/constants/api_constants.dart`) unchanged. Both apps talk
to the **same** backend.

---

## 2. Add a single "app variant" constant

Create `lib/core/constants/app_variant.dart`:

```dart
import 'auth_constants.dart';

/// Which half of the product this build is. The two apps share one backend; this build
/// only ever signs up, signs in or shows female hosts (`service_provider`).
class AppVariant {
  AppVariant._();

  /// The only gender this app offers. The signup screen never shows a choice.
  static const String gender = AuthConstants.genderFemale;

  /// The only role allowed to use this app.
  static const String role = AuthConstants.roleServiceProvider;

  /// Shown when an account of the other role tries to sign in here.
  static const String wrongAppMessage =
      'This number is registered on the MalluFriend app. '
      'Please sign in there, or use a different number.';
}
```

Every later step reads from `AppVariant`, so there is one place to check.

---

## 3. Signup: auto-select female, hide the male option

**File:** `lib/views/auth/complete_profile_view.dart`

1. Change `String? _gender;` to a fixed value:
   ```dart
   final String _gender = AppVariant.gender;
   ```
2. In `_submit()`, delete the `if (gender == null) { … 'Please choose whether you are a
   woman or a man' … }` block. It can no longer happen.
3. In `build()`, delete the whole `Text('I am', …)` label and the `Row` holding both
   `_GenderTile`s (Male / Female). **Do not leave the Male tile visible.** The user must
   not see any gender choice.
   - Optional: keep one line of copy in its place, such as
     `Text('You\'ll get a studio: choose audio or video, go online and earn.', style: AppTextStyles.caption)`.
4. `total` for the step indicator currently reads
   `onboardingStepCountForRole(AuthConstants.roleUser)`. Change it to
   `onboardingStepCountForRole(AuthConstants.roleServiceProvider)` (4 steps).
5. Delete the `_GenderTile` class if nothing else uses it, and add the import for
   `app_variant.dart`.

**File:** `lib/controllers/otp_controller.dart`, `completeSignup()`

Make the role impossible to get wrong, even if a caller passes something else:

```dart
final role = AppVariant.role;           // was: AuthConstants.roleForGender(gender)
...
await _provider.updateProfile(gender: AppVariant.gender);
```

You can also drop the `gender` parameter from `completeSignup()` and its call site.

---

## 4. Login: refuse member (`user`) accounts — the important one

An **existing** number never reaches the signup screen, so the check has to run after
`verify` and after a restored session.

### 4a. After OTP verify

**File:** `lib/controllers/otp_controller.dart`, `verify()`

The response already includes the user, so check it **before** adopting the session.
That way no token is saved, no socket opens and no push token is registered for the wrong
account:

```dart
if (result.isNewUser) { ... }                     // unchanged
final session = result.session!;
if (session.user.role != AppVariant.role) {
  _finish();                                       // drop the challenge
  throw const AuthFlowException(
    AppVariant.wrongAppMessage,
    action: AuthErrorAction.restart,
  );
}
await _auth.applySession(session);
```

`lib/views/auth/otp_view.dart` already shows `AuthFlowException.message` in a snackbar.
Check that the `restart` action sends the user back to `PhoneView`, and add that if it
doesn't.

### 4b. On cold start (a saved session)

**File:** `lib/controllers/auth_controller.dart`, `bootstrap()`

After `fresh` (or `cached`) is loaded, refuse the wrong role:

```dart
if (fresh.role != AppVariant.role) {
  await _clearSession();
  return false;
}
```

Do the same in the "server unreachable, use cached user" branch.

### 4c. Belt and braces

**File:** `lib/views/auth/onboarding_router.dart`, `resume()`

Delete the whole `if (user.role != AuthConstants.roleServiceProvider) { … }` branch. In
this app every account is a creator, so the router always runs the creator steps (DOB →
photo → availability → HomeShell).

---

## 5. Remove the remaining member (`user`) and male-option paths

The female app has **no** `user` screens. Search for `isServiceProvider`, `isCreator`,
`roleUser` and `genderMale`, and simplify each one to the creator branch:

| File | Change |
|---|---|
| `lib/views/creator_console/edit_profile_view.dart` | Remove the `Gender` label and both `_ChoiceTile`s (Woman/Man). Don't send `gender` on save. Gender stays `female` and can't be changed. |
| `lib/core/constants/auth_constants.dart` | Leave `genderMale`/`roleUser` in place (models still parse them), but nothing in the UI may offer them. **Required:** change `roleForGender` to always return `roleServiceProvider` (it returns `roleUser` in the copied code), and update its doc comment to say this is the host app. |
| `lib/views/home/home_shell.dart` | `isCreator` is always true. You can hard-code `true` and delete the user-only branches (`DiscoveryController`, etc.). |
| `lib/views/auth/onboarding_dob_view.dart`, `onboarding_photo_view.dart` | The `_isCreator == false` branches are dead code. Leave them or remove them, but they must not be reachable. |
| `lib/views/chat/chat_inbox_view.dart` | The "Browse creators" action is user-only and never shows here. |
| `lib/views/home/tabs/profile_tab.dart` | Fallback name `'${AppBranding.appName} member'` → use `'Host'`. |

**Leave the backend role strings (`user`, `service_provider`) exactly as they are.** Only
the UI changes.

> Do **not** remove wallet top-up or Razorpay if hosts still need them. If hosts only earn
> and withdraw, the top-up screen and the `razorpay_flutter` dependency can go. Confirm
> with the product owner before removing either.

---

## 6. App name → "M FRND HOST"

| File | Change |
|---|---|
| `lib/core/constants/app_branding.dart` | `appName = 'M FRND HOST'`, `namePrefix = 'M FRND'`, `nameSuffix = ' HOST'` (note the leading space). Update `tagline`, `splashKicker` and `badge` to host copy, e.g. tagline `'Go live. Get paid.'`, kicker `'CHAT · CALL · EARN'`, badge `'Verified hosts only'`. |
| `lib/main.dart` | Rename the class `MalluFriendApp` → `MFrndHostApp` (optional but tidy). Title already reads `AppBranding.appName`. |
| `lib/core/notifications/callkit_ui.dart` | `appName: 'MalluFriend'` → `appName: AppBranding.appName`. |
| `lib/controllers/topup_controller.dart` | Razorpay `name: 'Fidha'` → `AppBranding.appName` (only if top-up is kept). |
| `android/app/src/main/AndroidManifest.xml` | `android:label="M FRND HOST"` |
| `ios/Runner/Info.plist` | `CFBundleDisplayName` and `CFBundleName` → `M FRND HOST`. Also replace "MalluFriend" in the three usage strings (camera, photos, microphone). |
| `pubspec.yaml` | `description: "M FRND HOST — chat, call and earn."` Leave `name: fidha_dating_app` unchanged. Renaming it would break every `package:` import. |

After the edits, run `grep -rn "MalluFriend\|Mallu\|Fidha" lib android ios` and fix any
user-visible text that's left.

---

## 7. Logo → `assets/logo/female_logo.jpeg`

The source logo is 1254×1254 with a white background. It shows the pink/black "M" emblem
with a crown, the words "M FRND", and "HOST" under them.

### 7a. Launcher icon (home screen)

The words are unreadable at icon size, so make the **emblem only** (the two figures, the
crown, the M and the play triangle) and crop off the "M FRND / HOST" text:

1. Crop `female_logo.jpeg` to the emblem area (roughly x 330–930, y 180–770), centre it
   on a square, and save as `assets/logo/female_icon.png` (1024×1024, white background).
2. Make the Android adaptive foreground: the same emblem on a **transparent** background,
   padded so it fits inside the central 66% safe zone →
   `assets/logo/female_icon_foreground.png`.
3. Make the monochrome version (Android 13 themed icons): emblem as a single solid colour
   on transparent → `assets/logo/female_icon_monochrome.png`.
4. In `pubspec.yaml` → `flutter_launcher_icons`:
   ```yaml
   image_path: "assets/logo/female_icon.png"
   adaptive_icon_background: "#FFFFFF"
   adaptive_icon_foreground: "assets/logo/female_icon_foreground.png"
   adaptive_icon_monochrome: "assets/logo/female_icon_monochrome.png"
   ```
   Also update the comment above it, which mentions `app_logo.jpeg`.
5. Regenerate with `dart run flutter_launcher_icons`.
   - **Check** that `android/app/src/main/res/mipmap-*/ic_launcher_foreground.png`,
     `ic_launcher_background.png` and `ic_launcher_monochrome.png` still exist afterwards,
     and that `mipmap-anydpi-v26/ic_launcher.xml` points at them. These were deleted by
     mistake once in this repo (see commit `92109dc`).

### 7b. In-app logo (splash, phone screen, auth header)

`lib/core/widgets/brand_logo.dart` loads `assets/brand/mark-light.png` (light surfaces /
the white disc) and `assets/brand/mark-dark.png` (dark theme).

- Replace both files with the emblem on a **transparent** background (same crop as 7a).
  The emblem's black figure disappears on a dark background, so for `mark-dark.png`
  recolour the black half to white or light grey.
- Optionally add the full logo (with "M FRND HOST" text) as `assets/brand/logo-full.png`
  for the splash screen. If you add it, also add it under `flutter: assets:` in
  `pubspec.yaml`.
- `BrandWordmark` (same file) renders `namePrefix` + `nameSuffix` in the serif font. With
  the names from section 6 it reads "M FRND HOST". If that clashes with the logo's
  geometric sans, change it to `AppTextStyles.sans` with `FontWeight.w800`.

### 7c. Brand colours (optional, recommended)

The new logo uses a **pink → violet** gradient (about `#FF2E63 → #7B2FF7`) with near-black
`#111111`. If the host app should look different from the male app, adjust
`lib/core/theme/app_colors.dart` (`brand`, `rose`, `violet`) and the CallKit
`backgroundColor: '#FF4E88'` in `callkit_ui.dart`.

---

## 8. Separate app identity (so both apps can be installed and published)

Two apps can't share a package ID / bundle ID. Without a new one, the female build
**overwrites** the male app on the phone.

Suggested IDs (replace with the real company domain before release):

- Android: `com.mfrnd.host`
- iOS: `com.mfrnd.host`

### Android
1. `android/app/build.gradle` → `namespace "com.mfrnd.host"` and
   `applicationId "com.mfrnd.host"`.
2. Move `android/app/src/main/kotlin/com/example/fidha_dating_app/MainActivity.kt` to
   `android/app/src/main/kotlin/com/mfrnd/host/MainActivity.kt`, and change its first line
   to `package com.mfrnd.host`.
3. If any other file under `android/` declares `com.example.fidha_dating_app` (search for
   it), update it.
4. **Firebase:** add an Android app with package `com.mfrnd.host` in the same Firebase
   project the backend uses, download its `google-services.json` and put it at
   `android/app/google-services.json`. `build.gradle` checks the package name and turns
   push **off** with a warning if it doesn't match.
5. Use a **new release keystore** for the host app (or at least a new upload key in Play
   Console). It's a separate Play Store listing.

### iOS
1. `ios/Runner.xcodeproj/project.pbxproj` → every `PRODUCT_BUNDLE_IDENTIFIER =
   com.example.fidhaDatingApp` becomes `com.mfrnd.host` (and `.RunnerTests` for the test
   target). Easiest in Xcode: Runner target → Signing & Capabilities.
2. Create the App ID in the Apple Developer portal with **Push Notifications**, **Background
   Modes (VoIP, remote notifications, audio)** and the same capabilities as the male app
   (check `ios/Runner/Runner.entitlements`).
3. Firebase: add an iOS app `com.mfrnd.host` and drop its `GoogleService-Info.plist` into
   `ios/Runner/`.
4. **VoIP / CallKit push:** the backend sends iOS VoIP pushes to an APNs topic of
   `<bundle id>.voip`. Hosts are the ones who **receive** calls, so this matters most in the
   female app. Ask the backend developer to send VoIP pushes to `com.mfrnd.host.voip` for
   this app's devices (see section 10).
5. `cd ios && pod install`.

---

## 9. For reference only: how the male app differs (do NOT apply in this copy)

The male app (the original `frontend/`) is changed separately. It's described here so the
female copy stays consistent with it:

- **Anyone can join.** Signup still shows the Male / Female choice, but **whichever is
  picked, the account is created as a member (`user`)**. A woman who signs up there is a
  normal member browsing hosts, not a host. `roleForGender` there always returns
  `roleUser`.
- The male app only shows member screens: discovery of the women's (host) profiles, the
  feed, the wallet, chat and calls. It has no creator Studio.
- A host (`service_provider`) number that tries the male app is refused with a message
  pointing to **M FRND HOST**. This is the mirror of section 4.
- Name "MalluFriend", the current logo and the current package IDs stay the same.

What this means for **this** copy:

- Every account that signs in here must be a `service_provider`. Any `user` account is
  refused (section 4), **including a woman who registered on the male app**, because her
  account is a member account. The refusal message points her to MalluFriend, or to sign
  up here with a different number.
- One phone number can only be on one app, because the backend has one account per number.

---

## 10. Backend notes (one backend serves both apps)

No backend change is **required** for the apps to work. The client-side checks in
section 4 cover login. These are recommended to make it airtight:

1. **Enforce the role server-side.** Have both apps send a header such as
   `X-App-Variant: host` / `X-App-Variant: member` (add it in
   `lib/core/network/api_client.dart`). Then have `/api/auth/otp/verify` and
   `/api/auth/signup/complete` reject a role that doesn't match the variant (403 with a
   clear message). A modified client could otherwise still sign in through the wrong app.
2. **Signup role.** Female app signup always sends `role: service_provider`; male app
   signup always sends `role: user`, whichever gender was picked. Nothing on the backend
   needs to change for this. (The male app's gender answer isn't stored for `user`
   accounts today, because `/api/auth/signup/complete` has no gender field. That's a
   male-app concern, not this copy's.)
3. **Gender on creator profile.** `PATCH /api/provider/me` can stay as is. Optionally lock
   `gender` to `female` for service providers.
4. **Push / VoIP.** Push devices are registered per account, so FCM needs nothing new
   beyond adding both apps to the same Firebase project. The **iOS VoIP push** uses an APNs
   topic tied to the bundle ID. If the backend has a single hard-coded bundle ID / topic,
   it needs to send the host app's VoIP pushes to `com.mfrnd.host.voip`. Store the bundle
   ID with each registered device, or use one APNs topic per role.
5. **Razorpay / top-up:** shared, no change.

---

## 11. Checklist before calling it done

- [ ] `flutter analyze` is clean, and `flutter run` works on Android and iOS.
- [ ] A **new** number: signup shows name + email only (no gender choice), the account is
      created as `service_provider`, and the creator profile shows gender `female`.
- [ ] Onboarding runs DOB → photo → availability → creator Studio.
- [ ] An **existing member (`user`) number from the male app**, whether male or female,
      gets the "registered on the MalluFriend app" message in this app. Nothing is saved,
      and the app stays on the phone screen.
- [ ] An existing host (`service_provider`) number signs straight in to the Studio.
- [ ] Killing and reopening the app with a saved wrong-role session lands on the phone
      screen, not inside the app.
- [ ] The edit profile screen shows no gender picker.
- [ ] The launcher icon, splash, phone screen and auth header all show the new M FRND HOST
      emblem, in light and dark theme.
- [ ] The app name shows as **M FRND HOST** under the icon on Android and iOS, on the
      incoming-call (CallKit) screen, and in the iOS permission prompts.
- [ ] Both apps are installed **side by side** on one phone (different package IDs).
- [ ] Push works in the host app: an incoming call rings the host with the app in the
      background, including the iOS VoIP / CallKit screen.
- [ ] `grep -rni "mallufriend\|fidha" lib android ios` returns nothing user-visible.
