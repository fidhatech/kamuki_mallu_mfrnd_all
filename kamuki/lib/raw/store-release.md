# Releasing KAMUKI to Google Play and the App Store

| | Android | iOS |
|---|---|---|
| App ID | `com.kamuki.app` | `com.kamuki.app` |
| App name | KAMUKI | KAMUKI |
| Version | `version:` in `pubspec.yaml` (`1.0.0+2` = name 1.0.0, build 2) | same |

**Bump the build number (`+N`) on every upload.** Both stores refuse a build number they have
already seen.

---

## Android (Google Play)

### Signing (already set up)

- Upload keystore: `android/app/upload-keystore.jks` (alias `upload`, RSA 2048, valid until 2054).
  Owner: CN=KAMUKI, Fidha Technologies Private Limited, Ernakulam, Kerala, IN.
  This is KAMUKI's own key, separate from MalluFriend's.
- Passwords: `android/key.properties`. **Both files are gitignored. Never commit them.**
- **Backup:** `~/Documents/kamuki-signing-backup/`. Copy it to a password manager or a drive
  that isn't this laptop. If the key is lost, the upload key can be reset through Play support
  (because Play App Signing holds the real app key), but that takes days.
- Upload certificate fingerprints (Firebase and some SDKs ask for these):
  - SHA-1: `97:D7:E4:11:E0:D0:71:30:8E:97:CB:40:73:31:17:FE:34:F6:8B:DF`
  - SHA-256: `83:3E:C5:A5:86:F5:C7:D3:D9:C4:88:D7:38:49:54:49:C6:BD:68:34:0A:2D:4A:D9:BD:D3:C1:67:6F:4E:BE:C9`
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

1. **Firebase:** `android/app/google-services.json` already has a `com.kamuki.app` client, so
   push is on. Add the SHA-1 above to that Android app in the Firebase console (Project
   settings → your apps → com.kamuki.app → Add fingerprint), and after the first upload also
   add the *app signing* SHA-1 shown in Play Console → Setup → App signing.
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

- Bundle ID `com.kamuki.app`.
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
   `com.kamuki.app` App ID. Check **Push Notifications** and **Background Modes → Voice over IP,
   Remote notifications** are listed.
3. **App Store Connect → My Apps → +:** platform iOS, name KAMUKI, bundle ID
   `com.kamuki.app`, primary language, SKU (e.g. `kamuki-ios`).
4. **Firebase iOS app** (push on iPhone): add an iOS app with bundle ID `com.kamuki.app`,
   download `GoogleService-Info.plist` into `ios/Runner/` and add it to the Runner target in Xcode.
   Upload your APNs key (.p8) in Firebase → Cloud Messaging.
5. **Backend VoIP push — not ready for KAMUKI yet.** The shared backend sends iOS VoIP pushes
   to ONE bundle ID (`APNS_BUNDLE_ID`, `backend/src/services/push/providers/apns.js`), which is
   MalluFriend's. Changing it to `com.kamuki.app` would break MalluFriend's iPhone calls. Until
   the backend can send to several bundle IDs, a backgrounded KAMUKI iPhone won't ring for calls.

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
