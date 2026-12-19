import express from "express";
import {
  getChannels,
  requestOtp,
  resendOtp,
  verifyOtp,
  googleSignIn,
  appleSignIn,
  signupComplete,
  login,
  logout,
  me,
  patchMe,
  deleteMe,
} from "../controllers/auth.controller.js";
import { requireAuth } from "../middlewares/auth.js";

const router = express.Router();

/**
 * @swagger
 * /api/auth/otp/channels:
 *   get:
 *     summary: List OTP delivery channels currently available
 *     description: >
 *       Returns the channels the server can actually deliver on right now. Clients should
 *       render a "resend on WhatsApp" affordance only if `whatsapp` appears here, rather
 *       than hardcoding it — WhatsApp is disabled until a WABA and approved template exist.
 *     tags: [Auth]
 *     responses:
 *       200:
 *         description: Available channels.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 channels:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       name: { type: string, example: sms }
 *                       label: { type: string, example: SMS }
 *                 default: { type: string, example: sms }
 */
router.get("/otp/channels", getChannels);

/**
 * @swagger
 * /api/auth/otp/request:
 *   post:
 *     summary: Request an OTP for a mobile number (login or signup)
 *     description: >
 *       Starts a challenge and delivers a code. The same response is returned whether the
 *       number is registered, unregistered, or a bypass number — deliberately, so this
 *       endpoint cannot be used to enumerate which numbers have accounts.
 *
 *       If the number is a registered bypass number, no message is sent and the entry's
 *       fixed code applies; `channel` will be null in that case.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone]
 *             properties:
 *               phone:
 *                 type: string
 *                 description: E.164 (+919876543210) or a bare national number (defaults to +91).
 *                 example: "+917869088589"
 *               channel:
 *                 type: string
 *                 enum: [sms, whatsapp]
 *                 default: sms
 *     responses:
 *       200:
 *         description: Challenge created (and delivered, unless this is a bypass number).
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 phone: { type: string, example: "+917869088589" }
 *                 challengeId: { type: string }
 *                 channel: { type: string, nullable: true, example: sms }
 *                 expiresInSeconds: { type: integer, example: 300 }
 *                 resendAvailableInSeconds: { type: integer, example: 60 }
 *       400:
 *         description: Invalid phone number, or the requested channel is unavailable.
 *       429:
 *         description: Too many OTP requests for this number in the last hour.
 *       502:
 *         description: The provider rejected the send; nothing was delivered.
 */
router.post("/otp/request", requestOtp);

/**
 * @swagger
 * /api/auth/otp/resend:
 *   post:
 *     summary: Re-deliver the same OTP, optionally on a different channel
 *     description: >
 *       Sends the **same** code again rather than issuing a new one, so a delayed original
 *       message never leaves the user holding a dead code. This is what backs a
 *       "didn't get it? send on WhatsApp" button.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [challengeId]
 *             properties:
 *               challengeId: { type: string }
 *               channel: { type: string, enum: [sms, whatsapp], default: sms }
 *     responses:
 *       200:
 *         description: Re-delivered. `delivered` is false for bypass numbers (nothing to send).
 *       400:
 *         description: Challenge expired, already used, or channel unavailable.
 *       404:
 *         description: Unknown challenge.
 *       429:
 *         description: Resend cooldown has not elapsed.
 */
router.post("/otp/resend", resendOtp);

/**
 * @swagger
 * /api/auth/otp/verify:
 *   post:
 *     summary: Verify an OTP and receive a session or a signup token
 *     description: >
 *       On success the challenge is consumed and cannot be replayed. If the number already
 *       has an account, a full session `token` is returned. If it does not, a short-lived
 *       `signupToken` is returned instead — pass it to `/api/auth/signup/complete`.
 *
 *       A `signupToken` is NOT a session token and is rejected by every authenticated route.
 *
 *       Bypass numbers never receive a signup token: the account is created automatically
 *       from the bypass entry's role and name on first login.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [challengeId, code]
 *             properties:
 *               challengeId: { type: string }
 *               code: { type: string, example: "482915" }
 *     responses:
 *       200:
 *         description: Verified — either a session or a signup token.
 *         content:
 *           application/json:
 *             schema:
 *               oneOf:
 *                 - type: object
 *                   properties:
 *                     isNewUser: { type: boolean, example: false }
 *                     token: { type: string }
 *                     user: { type: object }
 *                 - type: object
 *                   properties:
 *                     isNewUser: { type: boolean, example: true }
 *                     signupToken: { type: string }
 *                     phone: { type: string }
 *       400:
 *         description: Challenge expired or already used.
 *       401:
 *         description: Incorrect code, or attempts exhausted (the challenge is then dead).
 *       404:
 *         description: Unknown challenge.
 */
router.post("/otp/verify", verifyOtp);

/**
 * @swagger
 * /api/auth/google:
 *   post:
 *     summary: Sign in with Google
 *     description: >
 *       The app signs in with Google through Firebase Auth and sends the Firebase ID token.
 *       Answers like /api/auth/otp/verify — a session for a known Google account, or a signup
 *       token (finish with /api/auth/signup/complete) for a new one. Accounts are matched on
 *       the Google account id, never on email. Needs the backend's FIREBASE_* credentials.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [idToken]
 *             properties:
 *               idToken: { type: string, description: Firebase Auth ID token from a Google sign-in. }
 *     responses:
 *       200:
 *         description: Verified — either a session or a signup token.
 *         content:
 *           application/json:
 *             schema:
 *               oneOf:
 *                 - type: object
 *                   properties:
 *                     isNewUser: { type: boolean, example: false }
 *                     token: { type: string }
 *                     user: { type: object }
 *                 - type: object
 *                   properties:
 *                     isNewUser: { type: boolean, example: true }
 *                     signupToken: { type: string }
 *                     name: { type: string, nullable: true, description: Google profile name, for prefill. }
 *                     email: { type: string, nullable: true, description: Verified Google email, for display. }
 *       400:
 *         description: idToken missing.
 *       401:
 *         description: The token is invalid, expired, from another Firebase project, or not a Google sign-in.
 *       503:
 *         description: Firebase credentials aren't configured on the backend.
 */
router.post("/google", googleSignIn);

/**
 * @swagger
 * /api/auth/apple:
 *   post:
 *     summary: Sign in with Apple
 *     description: >
 *       Same contract as /api/auth/google, for a Firebase ID token from a Sign in with Apple
 *       sign-in. Accounts are matched on Apple's user id. Apple never puts the user's name in the
 *       token, so `name` is always null here — the app prefills it from Apple's own sign-in
 *       result, which carries it on the first sign-in only. The email may be an Apple private
 *       relay address.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [idToken]
 *             properties:
 *               idToken: { type: string, description: Firebase Auth ID token from a Sign in with Apple sign-in. }
 *     responses:
 *       200:
 *         description: Verified — either a session or a signup token (same shapes as /api/auth/google).
 *       400:
 *         description: idToken missing.
 *       401:
 *         description: The token is invalid, expired, from another Firebase project, or not an Apple sign-in.
 *       503:
 *         description: Firebase credentials aren't configured on the backend.
 */
router.post("/apple", appleSignIn);

/**
 * @swagger
 * /api/auth/signup/complete:
 *   post:
 *     summary: Finish registration for a phone verified by OTP, or a Google / Apple account
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [signupToken, name, role]
 *             properties:
 *               signupToken: { type: string, description: From /api/auth/otp/verify, /api/auth/google or /api/auth/apple. }
 *               name: { type: string }
 *               role: { type: string, enum: [user, service_provider] }
 *               email: { type: string, format: email, description: "Optional profile data, not a credential. Ignored for a Google / Apple signup, which keeps its verified provider email." }
 *     responses:
 *       201:
 *         description: Account created; returns a session token. Wallet (and provider profile) are provisioned.
 *       400:
 *         description: Missing name or invalid role.
 *       401:
 *         description: Invalid or expired signup token.
 *       409:
 *         description: An account already exists for this number or Google / Apple account.
 */
router.post("/signup/complete", signupComplete);

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Admin login with email and password
 *     description: >
 *       Admins only. `user` and `service_provider` accounts have no password at all — they
 *       authenticate by OTP. This exists so the admin panel stays reachable when SMS
 *       delivery is not.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *     responses:
 *       200:
 *         description: >
 *           Returns a JWT and the admin user, and sets the HttpOnly `fidha_admin_session`
 *           cookie (SameSite=Strict, Path=/api) that the admin console authenticates with.
 *       400:
 *         description: "Email or password missing (`error.code`: MISSING_FIELDS)."
 *       401:
 *         description: >
 *           No account uses the email (NO_ACCOUNT), or the password is wrong (WRONG_PASSWORD,
 *           with `error.details.attemptsLeft`).
 *       403:
 *         description: The account isn't an admin (NOT_ADMIN) or has no password (NO_PASSWORD).
 *       429:
 *         description: >
 *           Sign-in paused after 5 wrong passwords for an email, or 20 failures from one IP, in
 *           15 minutes (TOO_MANY_ATTEMPTS, with `error.details.retryAfterMinutes`).
 */
router.post("/login", login);

/**
 * @swagger
 * /api/auth/logout:
 *   post:
 *     summary: End an admin console session
 *     description: >
 *       Clears the HttpOnly `fidha_admin_session` cookie that `/login` sets. Bearer tokens are
 *       stateless and unaffected; a client holding one just discards it.
 *     tags: [Auth]
 *     responses:
 *       204:
 *         description: The session cookie was cleared.
 */
router.post("/logout", logout);

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Return the currently authenticated account
 *     tags: [Auth]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: The current user.
 *       401:
 *         description: Missing, invalid, or non-session token.
 */
router.get("/me", requireAuth, me);

/**
 * @swagger
 * /api/auth/me:
 *   patch:
 *     summary: Set the account's name, profile photo and/or date of birth
 *     description: >
 *       Any field may be sent alone. `name` (1–50 characters, trimmed) is the account name a
 *       `user` is shown by in chats and call history; a `service_provider`'s public name is
 *       `displayName` on `PATCH /api/provider/me`.
 *       For a `user` account, who has no `ServiceProviderProfile` to carry these on — this
 *       is their only avatar and their only place to record a birth date, and both are part
 *       of what `profileComplete` (returned on this account everywhere it appears) checks
 *       for that role. A `service_provider` may also set the photo here (their public
 *       creator-profile photo is the separate `PATCH /api/provider/me` field; this one is
 *       only the fallback other people's clients use when that one is unset), but keeps
 *       setting their date of birth on that same endpoint instead — sending it here for a
 *       service_provider is accepted but has no effect on `profileComplete` for that role.
 *     tags: [Auth]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, minLength: 1, maxLength: 50 }
 *               profilePhotoId: { type: string }
 *               dateOfBirth: { type: string, format: date }
 *     responses:
 *       200:
 *         description: The updated account.
 *       400:
 *         description: >
 *           No field given, an empty or over-long name, an invalid date, under the minimum age, wrong media kind,
 *           or an unconfirmed upload.
 *       401:
 *         description: Missing, invalid, or non-session token.
 *       403:
 *         description: Caller does not own the referenced media.
 */
router.patch("/me", requireAuth, patchMe);

/**
 * @swagger
 * /api/auth/me:
 *   delete:
 *     summary: Permanently delete the caller's own account
 *     description: >
 *       Anonymises the account: phone, email, date of birth and photos are removed, a
 *       creator's profile and posts are taken down, push devices and payout methods are
 *       deleted, and live sockets are disconnected. The same phone number can sign up again
 *       as a new account. Any remaining wallet balance is forfeited; ledger rows are kept
 *       as financial records. Cannot be undone.
 *     tags: [Auth]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       204:
 *         description: Account deleted. Discard the token.
 *       401:
 *         description: Missing, invalid, or non-session token.
 *       403:
 *         description: Admin accounts cannot delete themselves.
 *       404:
 *         description: Account not found or already deleted.
 *       409:
 *         description: A withdrawal is pending/processing, or a call or chat is live.
 */
router.delete("/me", requireAuth, deleteMe);

export default router;
