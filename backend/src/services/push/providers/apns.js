import http2 from "node:http2";
import jwt from "jsonwebtoken";
import appLogger from "../../../utils/appLogger.js";

// The ONLY module that talks to Apple Push Notification service or reads its credentials — the
// firebase.js / msg91.js / s3.js containment. Tests mock this file at the module boundary.
//
// It exists for one thing FCM cannot do: ring an iPhone whose app is killed. iOS only wakes a
// killed app for a PushKit VoIP push, which must go straight to APNs (FCM can't send one), and
// the app must report it to CallKit at once — so only `call` is ever sent here.

export const name = "apns";

// Reasons that mean "this token will never work again". Anything else (429, 5xx, a dropped
// connection) is transient and must NOT prune.
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);

const config = () => ({
  keyId: process.env.APNS_KEY_ID,
  teamId: process.env.APNS_TEAM_ID,
  // The .p8 key; env files and secret stores carry it on one line with literal "\n" escapes.
  privateKey: process.env.APNS_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  bundleId: process.env.APNS_BUNDLE_ID,
  production: process.env.APNS_PRODUCTION === "true",
});

export const isConfigured = () => {
  const { keyId, teamId, privateKey, bundleId } = config();
  return Boolean(keyId && teamId && privateKey && bundleId);
};

let warnedUnconfigured = false;

// Apple wants the provider token reused for 20–60 minutes; refreshing more often than every 20
// is rejected with TooManyProviderTokenUpdates.
let cachedJwt = null;
const providerToken = () => {
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && now - cachedJwt.iat < 40 * 60) return cachedJwt.token;
  const { keyId, teamId, privateKey } = config();
  const token = jwt.sign({ iss: teamId, iat: now }, privateKey, {
    algorithm: "ES256",
    header: { alg: "ES256", kid: keyId },
    noTimestamp: true,
  });
  cachedJwt = { token, iat: now };
  return token;
};

const host = () =>
  config().production ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com";

const sendOne = (session, deviceToken, body, { ttlMs }) =>
  new Promise((resolve) => {
    const headers = {
      ":method": "POST",
      ":path": `/3/device/${deviceToken}`,
      authorization: `bearer ${providerToken()}`,
      "apns-topic": `${config().bundleId}.voip`,
      "apns-push-type": "voip",
      "apns-priority": "10",
      // Seconds since epoch; 0 = deliver now or never.
      "apns-expiration": String(ttlMs ? Math.floor((Date.now() + ttlMs) / 1000) : 0),
    };
    const req = session.request(headers);
    let status = 0;
    let raw = "";
    req.setEncoding("utf8");
    req.on("response", (h) => {
      status = h[":status"];
    });
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let reason;
      try {
        reason = raw ? JSON.parse(raw).reason : undefined;
      } catch {
        reason = undefined;
      }
      resolve({ ok: status === 200, status, reason });
    });
    req.on("error", (err) => resolve({ ok: false, status: 0, reason: err.message }));
    req.setTimeout(10_000, () => {
      req.close();
      resolve({ ok: false, status: 0, reason: "timeout" });
    });
    req.end(JSON.stringify(body));
  });

/**
 * Sends one VoIP push to each token. Never throws for an unconfigured provider — returns
 * `{ skipped: true }` and warns once. Returns the dead tokens so the caller can prune them.
 */
export const send = async ({ tokens, data, ttlMs }) => {
  if (!isConfigured()) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      appLogger.warn(
        "iOS VoIP push is disabled: APNS_KEY_ID / APNS_TEAM_ID / APNS_PRIVATE_KEY / APNS_BUNDLE_ID are not set",
        "PUSH"
      );
    }
    return { skipped: true, successCount: 0, failureCount: 0, invalidTokens: [] };
  }

  const unique = [...new Set(tokens)];
  if (!unique.length) return { skipped: false, successCount: 0, failureCount: 0, invalidTokens: [] };

  const session = http2.connect(host());
  session.on("error", (err) => appLogger.warn(`APNs connection error: ${err.message}`, "PUSH"));
  try {
    const results = await Promise.all(unique.map((t) => sendOne(session, t, data, { ttlMs })));
    const invalidTokens = [];
    let successCount = 0;
    results.forEach((r, i) => {
      if (r.ok) successCount += 1;
      else if (DEAD_TOKEN_REASONS.has(r.reason)) invalidTokens.push(unique[i]);
    });
    return {
      skipped: false,
      successCount,
      failureCount: results.length - successCount,
      invalidTokens,
    };
  } finally {
    session.close();
  }
};

// Test-only: forget the cached provider token and the one-time warning.
export const _reset = () => {
  cachedJwt = null;
  warnedUnconfigured = false;
};
