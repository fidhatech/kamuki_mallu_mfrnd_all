# Privacy policy — what the MalluFriend app collects

Handoff for the backend team. The public page is `backend/public/privacy/index.html`, served at
`/privacy` (live URL: `https://13-207-173-124.sslip.io/privacy/` once `feat/callkit-calls` is
deployed). This file lists everything the **MalluFriend member app** (`frontend/`) asks for or
sends, so the page can be checked against it. Section 4 lists the edits the page needs.

Sources: `android/app/src/main/AndroidManifest.xml`, `ios/Runner/Info.plist`, `pubspec.yaml`
and the repositories under `lib/data/repositories/`.

---

## 1. Device permissions (AndroidManifest.xml)

| Permission | Why the app needs it | Personal data? | In the policy? |
|---|---|---|---|
| `INTERNET` | Talks to the API, the Socket.IO server and WebRTC | No | Not needed |
| `ACCESS_NETWORK_STATE` | Checks whether the phone is online before a call | No | Not needed |
| `CAMERA` | Video calls, and taking a photo to upload | Only what the user chooses to send | ✅ Yes |
| `RECORD_AUDIO` | Audio and video calls | Live call audio only. **Calls are not recorded** | ✅ Yes |
| `MODIFY_AUDIO_SETTINGS` | Switches between speaker and earpiece during a call | No | Not needed |
| `BLUETOOTH` | Routes call audio to a Bluetooth headset | No. The app does not scan for devices or read any device data | ⚠️ Add one line (see 4.3) |
| `POST_NOTIFICATIONS` | Incoming calls, messages, payment updates | Needs a push token | ✅ Yes (push token) |
| `USE_FULL_SCREEN_INTENT` | Shows the incoming-call screen on a locked phone | No | Not needed (declare it in the Play Console instead, see section 5) |

`camera` and `microphone` are marked `required="false"`, so the app installs on devices without them.

**Not requested:** location (fine or coarse), contacts, call log, SMS, phone state, storage,
accounts, advertising ID. The app has no analytics, crash-reporting or ads SDK.

## 2. iOS permissions (Info.plist)

| Key | Text shown to the user |
|---|---|
| `NSCameraUsageDescription` | "MalluFriend uses your camera for video calls and to take photos for your posts and profile." |
| `NSMicrophoneUsageDescription` | "MalluFriend uses your microphone for audio and video calls." |
| `NSPhotoLibraryUsageDescription` | "MalluFriend needs access to your photos so you can add them to your posts and profile." |

The app also uses a PushKit **VoIP push token** (CallKit) to ring a closed iPhone for incoming calls.

## 3. Data the app sends to the backend

| Data | When | Required? | Notes |
|---|---|---|---|
| Phone number | Sign-in (OTP) | Yes | Sent to MSG91 to deliver the code |
| Name | Signup (`/api/auth/signup/complete`), profile edit | Yes | |
| Email | Signup, profile | **Optional** | Also passed to Razorpay checkout as a prefill |
| Gender (male / female) | Signup screen | Asked | **Not stored for members.** In this app either answer creates a member account, and gender is only written to a *host* profile |
| Date of birth | Onboarding | Yes | Used for the 18+ check |
| Profile photo | Onboarding / profile | Optional | Uploaded straight to S3 with a presigned URL |
| Chat messages and attachments | Chat | — | Attachments expire after 24 hours |
| Call metadata | Each call | — | Who, when, how long, audio or video. **Audio and video are never recorded or stored** |
| Wallet activity | Top-ups, calls, chat, subscriptions, unlocks | — | |
| Payment | Top-up | — | Card / UPI details are entered in Razorpay's checkout. The app and backend never see them |
| FCM push token (Android and iOS) | After sign-in | — | |
| PushKit VoIP token (iOS only) | After sign-in | — | Sent directly to Apple (APNs), never to Firebase |
| Sign-in token (JWT) | After sign-in | — | Kept **on the device only**, in encrypted storage (`flutter_secure_storage`) |

**Other app behaviour worth stating:**
- **Screenshots and screen recording are blocked** app-wide (Android `FLAG_SECURE`) to protect paid content.
- The app's API logger strips phone numbers, OTP codes and tokens before writing a log line.

## 4. Changes made to the page (6 October 2026)

Done in `backend/public/privacy/index.html` and `backend/public/delete-account/index.html`.
They go live on the next backend deploy.

**Company and contact** (section 10 and the deletion page; replaces every `[YOUR …]` placeholder):

> Fidha Technologies Private Limited
> 10/1744, Suite No. 1037, Sowbhagya Building, Athani, Ernakulam, Kerala 682030, India
> mallufrndsupport@gmail.com

**Content added:**
- Section 1: email address (optional), gender, push tokens (Firebase, and Apple VoIP on iPhone),
  and a line on Bluetooth (call audio to a headset only).
- Section 1 (payments): Razorpay receives the phone number and, if given, the email to prefill checkout.
- Section 7: the sign-in token is stored encrypted on the device, and screenshots are blocked.

**Still open:**
- Section 10 is titled "Contact and grievance officer" but names no person. The DPDP Act
  expects a named grievance officer, so add one.
- The page covers both apps. Check the M FRND HOST app (`femaleapp/`) against it the same way.

## 5. Store forms (not part of the page, but they need the same facts)

**Google Play → Data safety**

| Category | Collected | Shared | Purpose |
|---|---|---|---|
| Personal info: name, email, phone number, date of birth | Yes | Phone number with MSG91 (OTP), phone/email with Razorpay | Account management, app functionality |
| Photos | Yes (user-chosen only) | No | App functionality |
| Audio | **No.** It's streamed live during calls, not collected | — | — |
| Messages: in-app messages | Yes | No | App functionality |
| Financial info: purchase history | Yes | Razorpay | App functionality |
| Device or other IDs: push token | Yes | Firebase | App functionality |
| Location, contacts, app activity, web history | No | — | — |

- Encrypted in transit: **Yes**. Users can request deletion: **Yes** (in-app and at `/delete-account/`).
- **Full-screen intent:** declare it in the Play Console as a **calling app** (incoming calls).
  Otherwise, from Android 14 the permission is revoked and the call screen won't show on a locked phone.

**App Store → App Privacy:** the same items, all "linked to the user", none used for tracking.
