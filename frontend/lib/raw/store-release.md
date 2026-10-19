# Releasing Mallu Frnd to Google Play and the App Store

| | Android | iOS |
|---|---|---|
| App ID | `mallu.frnd.com` | `mallu.frnd.com` (same as Android; registered in the Apple Developer account) |
| App name | Mallu Frnd | Mallu Frnd |
| Version | `version:` in `pubspec.yaml` (`1.0.0+1` = name 1.0.0, build 1) | same |

**Bump the build number (`+N`) on every upload.** Both stores refuse a build number they have
already seen.

---

## Android (Google Play)

### Signing (already set up)

- Upload keystore: `android/app/upload-keystore.jks` (alias `upload`, RSA 2048, valid ~27 years).
  Owner: Fidha Technologies Private Limited, Ernakulam, Kerala, IN.
- Passwords: `android/key.properties`. **Both files are gitignored. Never commit them.**
- **Backup:** `~/Documents/fidha-signing-backup/`. Copy it to a password manager or a drive
  that isn't this laptop. If the key is lost, the upload key can be reset through Play support
  (because Play App Signing holds the real app key), but that takes days.
- Upload certificate fingerprints (Firebase and some SDKs ask for these):
  - SHA-1: `A1:CD:ED:57:09:F0:F9:F5:60:45:F7:BD:A9:A4:82:D9:F2:89:CA:BD`
  - SHA-256: `7B:9B:22:80:BB:B7:53:E8:75:B5:98:3C:98:1C:9C:69:89:73:18:49:E5:F3:24:BA:03:04:58:B5:FC:7F:B7:1C`
- `android/app/build.gradle` signs release builds with it. Without `key.properties` it falls
  back to the debug key and prints a warning; Play rejects those builds.
- Release builds are shrunk with R8; keep rules for Razorpay, WebRTC, CallKit and local
  notifications are in `android/app/proguard-rules.pro`.

### Build

```sh
flutter build appbundle --release
# → build/app/outputs/bundle/release/app-release.aab
```

### Before the first upload

1. **Firebase (push is OFF until this is done).** `android/app/google-services.json` is
   registered for `com.example.fidha_dating_app`, not `mallu.frnd.com`, so the build
   skips the Google Services plugin and incoming-call pushes don't work. In the Firebase
   console: Project settings → Add app → Android → package `mallu.frnd.com`, add the
   SHA-1 above, download `google-services.json` into `android/app/`, rebuild.
2. **Play Console → Create app**, then under *App content*:
   - Privacy policy: `https://13-207-173-124.sslip.io/privacy/` (live once PR #2 is deployed;
     move it to your own domain before launch).
   - Data safety: answers in `lib/raw/privacy-policy.md` section 5.
   - Account deletion URL: `https://13-207-173-124.sslip.io/delete-account/`.
   - Content rating questionnaire: the app has user-to-user calls, chat and paid content.
   - Target audience: 18+ only.
   - **Full-screen intent:** declare "Calling app". Without it, Android 14+ revokes
     `USE_FULL_SCREEN_INTENT` and the incoming-call screen won't show on a locked phone.
   - App access: give reviewers a bypass phone number and OTP (see the admin console's
     bypass numbers), or they can't get past sign-in.
3. Enrol in **Play App Signing** (the default) and upload the `.aab` to Internal testing first.
4. New personal developer accounts must run a 14-day closed test with 12+ testers before
   production. Organisation accounts are exempt.

---

## iOS (App Store)

### Set up in the project

- Bundle ID `mallu.frnd.com`, matching the identifier registered in the Apple Developer account
  (was `mallu.frnd.com`, which isn't registered there, and before that `com.example.fidhaDatingApp`).
- Team `458QM4YT95`, automatic signing.
- `ITSAppUsesNonExemptEncryption = false` in `Info.plist`, so App Store Connect doesn't ask
  about export compliance on every build.
- Push entitlement (`aps-environment`) is present. Xcode switches it to production when exporting
  for the App Store.

### You need to do these (they need your Apple account)

1. **Xcode → Settings → Accounts:** sign in with the Apple Developer account that owns team
   `458QM4YT95` (ideally the Fidha Technologies organisation account). The saved login on
   this Mac (`support@teamworkapac.com`) is rejected. If the team is different, change it in
   Runner → Signing & Capabilities.
2. Open `ios/Runner.xcworkspace` → Runner → Signing & Capabilities: Xcode registers the
   `mallu.frnd.com` App ID. Check **Push Notifications** and **Background Modes → Voice over IP,
   Remote notifications** are listed.
3. **App Store Connect → My Apps → +:** platform iOS, name Mallu Frnd, bundle ID
   `mallu.frnd.com`, primary language, SKU (e.g. `mallufrnd-ios`).
4. **Firebase iOS app** (push on iPhone): add an iOS app with bundle ID `mallu.frnd.com`,
   download `GoogleService-Info.plist` into `ios/Runner/` and add it to the Runner target in Xcode.
   Upload your APNs key (.p8) in Firebase → Cloud Messaging.
5. **Backend VoIP push:** set `APNS_BUNDLE_ID=mallu.frnd.com` in the production secrets
   (plus `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` from the same .p8 key). The old value
   `com.example.fidhaDatingApp` will no longer reach the app.

### Build and upload

```sh
flutter build ipa --release
# → build/ios/ipa/*.ipa — upload with the Transporter app, or:
open build/ios/archive/Runner.xcarchive   # Xcode Organizer → Distribute App → App Store Connect
```

### App Store review notes

- Give a demo phone number and OTP (bypass number) in *App Review Information*.
- Privacy policy URL and App Privacy answers: see `lib/raw/privacy-policy.md`.
- Account deletion is in-app (Profile → Delete account), which Apple requires (5.1.1(v)).
- Coin purchases: Apple requires In-App Purchase for digital goods used inside the app
  (guideline 3.1.1). Selling coins through Razorpay on iOS is a likely rejection. Decide this
  before submitting.
