# Meta Ads (App Events) Integration Guide

How Fidha (`fidha.app.com`, Android only) reports installs, app opens and
registrations to Meta, so Meta ad campaigns can attribute and optimise on
signups. Part 2 has a prompt you can paste into Claude Code in another app to
set up the same thing on the same Meta Business / ad account.

---

## Part 1: How it works in this app

### 1.1 What gets sent to Meta

| When | What | Where in code |
|---|---|---|
| App start | SDK init, auto-logged events (install, activate), advertiser ID collection | `MetaAppEventsService.init()` in `lib/main.dart` |
| App start | Custom event `fidha_app_opened` (`source=startup`) | `MetaAppEventsService.logAppOpened()` in `lib/main.dart` |
| App start (already logged in) | `externalId` = userId from the stored JWT | `identifyFromStoredSession()` |
| OTP verified | `externalId` + phone | `lib/features/splash/user_auth/data/repositories/user_auth_repository_impl.dart` |
| Google sign-in | `externalId` + email | `lib/features/splash/user_auth/domain/usecases/signin_with_google_usecase.dart` |
| Onboarding finished (account created) | Full advanced matching (id, phone, name, gender, DOB, country) + standard `CompleteRegistration` event | `_reportRegistrationToMeta()` in `lib/features/onboarding/bloc/onboarding_bloc.dart` |

Why `CompleteRegistration` and advanced matching matter: Meta only counts the
**standard** `CompleteRegistration` event as a registration (a custom event name
is not), and without user data Meta can't match a signup to the person who
tapped the ad, so it shows up as an "unidentified user" in Events Manager.

### 1.2 Package

```yaml
# pubspec.yaml
dependencies:
  flutter_meta_appads_sdk: ^2.1.0+1
```

### 1.3 Android config

`android/app/src/main/res/values/strings.xml`

```xml
<resources>
    <string name="facebook_app_id">META_APP_ID</string>
    <string name="facebook_client_token">META_CLIENT_TOKEN</string>
    <string name="facebook_install_referrer_decryption_key">META_INSTALL_REFERRER_KEY</string>
</resources>
```

`android/app/src/main/AndroidManifest.xml`, inside `<application>`:

```xml
<!-- Meta SDK -->
<meta-data
    android:name="com.facebook.sdk.ApplicationId"
    android:value="@string/facebook_app_id" />
<meta-data
    android:name="com.facebook.sdk.ClientToken"
    android:value="@string/facebook_client_token" />
<meta-data
    android:name="com.facebook.sdk.AutoLogAppEventsEnabled"
    android:value="true" />
<meta-data
    android:name="com.facebook.sdk.AutoInitEnabled"
    android:value="true" />
<meta-data
    android:name="com.facebook.sdk.AdvertiserIDCollectionEnabled"
    android:value="true" />
<meta-data
    android:name="com.facebook.sdk.InstallReferrerDecryptionKey"
    android:value="@string/facebook_install_referrer_decryption_key" />
```

Where the values come from (Meta App Dashboard, developers.facebook.com):

- **App ID**: top of the dashboard / Settings > Basic.
- **Client token**: Settings > Advanced > Security > Client token.
- **Install referrer decryption key**: Settings > Basic > Android platform
  section ("Install Referrer Decryption Key"). Lets Meta read the Play Store
  install referrer for install attribution.

### 1.4 Dart service

All Meta calls go through one static class,
`lib/core/services/meta_app_events_service.dart`:

- `init()`: `initSdk(enableLogging: true)`, `setAutoLogAppEventsEnabled(true)`,
  `setAdvertiserIDCollectionEnabled(true)`, then `identifyFromStoredSession()`.
  Guarded by `_initialized`; every call is wrapped in try/catch so a Meta
  failure never breaks app start or login.
- `logAppOpened()`: custom event `fidha_app_opened`.
- `identify({userId, phone, email, name, gender, dob})`: advanced matching via
  `setUserData`. Values are normalised before being passed; the SDK SHA-256
  hashes them on device.
  - phone: digits only with country code (10-digit numbers get `91`)
  - email: trimmed, lowercase
  - name: lowercase, split into first / last
  - gender: `m` / `f`
  - DOB: `yyyy-MM-dd` → `yyyyMMdd`
  - country: `in` when a phone is present
- `logCompletedRegistration({method, role})`: standard
  `FBStandardEvent.completedRegistration` with
  `registrationMethod` (`phone` / `google`), `contentType` (`client` /
  `employee`) and `success=1`. Logged **once**, when the account is created,
  never on login.

### 1.5 Startup order (`lib/main.dart`)

```dart
await FirebaseNotificationService.init();
await FirebaseAnalyticsService.init();
await MetaAppEventsService.init();
await MetaAppEventsService.logAppOpened();
```

### 1.6 Meta dashboard setup (one time)

1. Meta App Dashboard > Settings > Basic > **Add platform > Android**:
   package name `fidha.app.com`, class name `fidha.app.com.MainActivity`,
   enable "Log in-app events automatically".
2. Business Settings: the app is owned by the Business account and the ad
   account is added under the app's **Connected assets** (Business Settings >
   Apps > the app > Connected assets / "Add ad accounts").
3. Events Manager: the app appears as a data source; check
   `CompleteRegistration` and `ActivateApp` arrive.
4. Ads Manager: create an **App promotion** campaign, pick the app, optimise
   for "App events > Complete registration".

### 1.7 Verifying

- `adb logcat | grep -iE "facebook|Meta"`: look for
  `Meta App Events SDK initialized`, `Meta user identified (...)`,
  `Meta CompleteRegistration logged (...)`.
- Events Manager > the app > **Test events**: events show within a few minutes.
- App Ads Helper (developers.facebook.com/tools/app-ads-helper) to check the
  app's ad setup and recent events.
- Before release, set `enableLogging: false` if you don't want SDK logs in
  production.

### 1.8 Privacy

Advertiser ID collection and advanced matching send (hashed) personal data to
Meta. The privacy policy (`lib/privacy_policy.text`) and the Play Console
Data safety form must declare this, and the app needs the
`com.google.android.gms.permission.AD_ID` permission (merged in by the SDK;
keep it, don't remove it with `tools:node="remove"`).

---

## Part 2: Using the same Meta account in another app

### 2.1 Same account, separate Meta App (recommended)

Use the **same Business account and the same ad account**, but create a **new
Meta App** (new App ID) for the other app. A Meta App ID represents one
product; if two apps share one App ID their installs and registrations are
mixed in one dataset and you can't run or measure campaigns for them
separately.

Steps in Meta:

1. developers.facebook.com > My Apps > **Create app** > use case
   "Other" / type "Business", and pick the **same Business portfolio** Fidha
   uses.
2. Settings > Basic > Add platform > **Android**: the new app's package name
   and `<package>.MainActivity`. Turn on automatic event logging.
3. Note the new **App ID**, **Client token** (Settings > Advanced) and
   **Install referrer decryption key** (Settings > Basic, Android section).
4. Business Settings > Apps > the new app > **Connected assets** > add the
   same ad account Fidha uses.
5. After the build is live on Play (or on internal testing), check Events
   Manager and the App Ads Helper, then create an App promotion campaign for it
   in the same ad account.

(Only if the other app is truly the same product, e.g. a variant build, would
you add its package name to Fidha's existing Android platform instead. Then
events from both land under the one App ID.)

### 2.2 Prompt for the other app

Open Claude Code in the other app's project and paste this, after filling in
the placeholders:

````text
Integrate Meta (Facebook) App Events into this Flutter app for Meta ads
attribution. Android only. Use the same approach as my other app (described
below). Read the codebase first to find the app start, login/OTP, Google
sign-in and "account created / onboarding finished" points, and match the
existing code style, naming and logging.

Meta values for THIS app (a separate Meta App under the same Business account
and ad account):
- Meta App ID: <NEW_APP_ID>
- Client token: <NEW_CLIENT_TOKEN>
- Install referrer decryption key: <NEW_INSTALL_REFERRER_KEY>
- Default country: <in> / dial code <91>
- Custom app-open event name: <appname>_app_opened

What to do:

1. Add `flutter_meta_appads_sdk: ^2.1.0+1` to pubspec.yaml.

2. android/app/src/main/res/values/strings.xml: add string resources
   `facebook_app_id`, `facebook_client_token`,
   `facebook_install_referrer_decryption_key` with the values above.

3. android/app/src/main/AndroidManifest.xml, inside <application>, add
   meta-data entries:
   - com.facebook.sdk.ApplicationId = @string/facebook_app_id
   - com.facebook.sdk.ClientToken = @string/facebook_client_token
   - com.facebook.sdk.AutoLogAppEventsEnabled = true
   - com.facebook.sdk.AutoInitEnabled = true
   - com.facebook.sdk.AdvertiserIDCollectionEnabled = true
   - com.facebook.sdk.InstallReferrerDecryptionKey =
     @string/facebook_install_referrer_decryption_key
   Do not remove the AD_ID permission the SDK merges in.

4. Create lib/core/services/meta_app_events_service.dart: a static class
   `MetaAppEventsService` with a private constructor, one
   `FlutterMetaAppAdsSdk` instance and an `_initialized` flag. Every SDK call
   is wrapped in try/catch and only logs on failure (never throws). Methods:
   - `init()`: initSdk(enableLogging: true), setAutoLogAppEventsEnabled(true),
     setAdvertiserIDCollectionEnabled(true); then identify the already
     logged-in user from stored session (user id) if there is one.
   - `logAppOpened()`: logEvents(FBLogEventCommand(eventName:
     '<appname>_app_opened', eventParameters: {'source': 'startup'})).
   - `identify({userId, phone, email, name, gender, dob})`: advanced matching
     with setUserData(FBSetUserDataCommand(type, value)) for each known field:
     externalId = userId; phone = digits only with country code (strip
     leading 00 / 0, prefix the dial code to 10-digit numbers); email trimmed
     lowercase; firstName/lastName from the lowercased name; gender 'm'/'f';
     dateOfBirth as yyyyMMdd; country when a phone is set. Skip empty fields.
     Pass normalised clear values (the SDK hashes them).
   - `logCompletedRegistration({method, role})`: logStandardEvent with
     FBStandardEvent.completedRegistration and parameters
     parameterNameRegistrationMethod = method, parameterNameContentType =
     role, parameterNameSuccess = '1'.

5. Wire it in:
   - main(): `await MetaAppEventsService.init();` then
     `await MetaAppEventsService.logAppOpened();` after Firebase init.
   - After OTP / phone login succeeds: identify(userId, phone).
   - After Google sign-in succeeds: identify(userId, email).
   - Where the account is actually created (onboarding/profile finished, NOT
     on every login): identify with everything collected (userId, phone,
     name, gender, dob, email) and then logCompletedRegistration(method:
     'phone' or 'google', role: <the user type, if the app has roles>).
   Get userId from wherever this app already stores the logged-in user (token
   claims, secure storage, profile model).

6. Run `flutter pub get` and `flutter analyze`, fix any issues, and tell me
   which files you changed and where each event fires. Don't commit.
````

### 2.3 Checklist for the other app

- [ ] New Meta App created in the same Business portfolio
- [ ] Android platform added with the other app's package name
- [ ] Same ad account added under the new app's Connected assets
- [ ] App ID, client token, install referrer key in `strings.xml`
- [ ] Manifest meta-data added
- [ ] `CompleteRegistration` fires once per new account, not on login
- [ ] Events visible in Events Manager > Test events
- [ ] Privacy policy and Play Data safety updated
