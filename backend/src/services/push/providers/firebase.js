import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { getAuth } from "firebase-admin/auth";
import appLogger from "../../../utils/appLogger.js";

// The ONLY module that imports the Firebase Admin SDK or reads its credentials — same
// containment as otp/providers/msg91.js and storage/providers/s3.js. That is why Google sign-in's
// ID-token check (verifyIdToken, below) lives here too, beside push. Tests mock this file (or
// the SDK beneath it) at the module boundary; no test ever reaches FCM.

export const name = "firebase";

// FCM's hard cap on tokens per multicast call.
export const MULTICAST_LIMIT = 500;

// Codes that mean "this token will never work again" — the app was uninstalled, the token
// rotated, or it was never valid. Anything else (quota, unavailable, internal) is transient and
// must NOT prune, or one bad minute at Google would unregister every device we have.
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

const credentials = () => ({
  projectId: process.env.FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  // Env files and secret stores carry the PEM on one line with literal "\n" escapes.
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
});

export const isConfigured = () => {
  const { projectId, clientEmail, privateKey } = credentials();
  return Boolean(projectId && clientEmail && privateKey);
};

export const projectId = () => process.env.FIREBASE_PROJECT_ID || null;

let warnedUnconfigured = false;
let messaging;

const getApp = () =>
  getApps().find((a) => a.name === "fidha-push") ??
  initializeApp({ credential: cert(credentials()) }, "fidha-push");

// Lazy, so importing this module never needs credentials — the app boots fine without Firebase
// and push simply never leaves the server.
const getClient = () => {
  if (!messaging) messaging = getMessaging(getApp());
  return messaging;
};

// FCM data payloads are string → string only; a number or boolean is rejected outright.
const stringifyData = (data = {}) =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v)])
  );

/**
 * Send one DATA-ONLY message to many tokens, batched at FCM's multicast limit. Data-only is
 * deliberate: the app's own handler decides how to display every type, so there is one display
 * and deep-link path instead of FCM's auto-tray plus the app's.
 *
 * Never throws for an unconfigured provider — returns `{ skipped: true }` and warns once.
 * Returns the dead tokens so the caller can prune them.
 */
export const send = async ({ tokens, data, priority = "high", ttlMs, collapseKey }) => {
  if (!isConfigured()) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      appLogger.warn(
        "Push is disabled: FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are not set",
        "PUSH"
      );
    }
    return { skipped: true, successCount: 0, failureCount: 0, invalidTokens: [] };
  }

  const unique = [...new Set(tokens)];
  const payload = stringifyData(data);
  const android = {
    priority,
    ...(ttlMs !== undefined && { ttl: ttlMs }),
    ...(collapseKey && { collapseKey }),
  };

  let successCount = 0;
  let failureCount = 0;
  const invalidTokens = [];

  for (let i = 0; i < unique.length; i += MULTICAST_LIMIT) {
    const batch = unique.slice(i, i + MULTICAST_LIMIT);
    const res = await getClient().sendEachForMulticast({ tokens: batch, data: payload, android });
    successCount += res.successCount;
    failureCount += res.failureCount;
    res.responses.forEach((r, idx) => {
      if (!r.success && DEAD_TOKEN_CODES.has(r.error?.code)) invalidTokens.push(batch[idx]);
    });
  }

  return { skipped: false, successCount, failureCount, invalidTokens };
};

/**
 * Verify a Firebase Auth ID token from the app (Google sign-in) and return its decoded claims.
 * Throws on a forged, expired or other-project token; callers must check isConfigured() first.
 */
export const verifyIdToken = (idToken) => getAuth(getApp()).verifyIdToken(idToken);

// Test-only: forget the lazily built client and the one-time warning.
export const _reset = () => {
  messaging = undefined;
  warnedUnconfigured = false;
};
