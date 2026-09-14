import OtpChallenge from "../../models/OtpChallenge.js";
import BypassNumber from "../../models/BypassNumber.js";
import { AppError } from "../../utils/AppError.js";
import appLogger from "../../utils/appLogger.js";
import { seal, open, safeEqual } from "../../utils/secretBox.js";
import { generateCode } from "./codeGenerator.js";
import { getChannel, DEFAULT_CHANNEL } from "./channels/index.js";

// NOT `Number(x) || fallback` — that turns a deliberate 0 (e.g. "no resend cooldown")
// back into the default, because 0 is falsy.
const num = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const config = () => ({
  ttlSeconds: num("OTP_TTL_SECONDS", 300),
  maxAttempts: num("OTP_MAX_ATTEMPTS", 5),
  resendCooldownSeconds: num("OTP_RESEND_COOLDOWN_SECONDS", 60),
  maxPerPhonePerHour: num("OTP_MAX_PER_PHONE_PER_HOUR", 5),
});

/**
 * Resolve an active bypass entry for a phone, honouring the global kill switch.
 * Returns null when bypass does not apply, so callers fall through to real delivery.
 */
export const resolveBypass = async (phone) => {
  if (process.env.BYPASS_ENABLED === "false") return null;

  const entry = await BypassNumber.findOne({ phone, isActive: true });
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt.getTime() <= Date.now()) return null;

  return entry;
};

const secondsUntil = (date) => Math.max(0, Math.ceil((date.getTime() - Date.now()) / 1000));

const lastDeliveryAt = (challenge) =>
  challenge.deliveries.length ? challenge.deliveries[challenge.deliveries.length - 1].sentAt : null;

const recordDelivery = async (challenge, channelName, result, error) => {
  challenge.deliveries.push({
    channel: channelName,
    provider: result?.provider ?? "msg91",
    providerRequestId: result?.providerRequestId ?? null,
    status: error ? "failed" : "sent",
    error: error ? String(error.message ?? error) : undefined,
    sentAt: new Date(),
  });
  await challenge.save();
};

const enforceHourlyCap = async (phone) => {
  const { maxPerPhonePerHour } = config();
  const since = new Date(Date.now() - 60 * 60 * 1000);
  // Counted from persisted rows rather than an in-process counter, so the limit survives a
  // restart and still holds if a second instance is added later.
  const recent = await OtpChallenge.countDocuments({ phone, createdAt: { $gte: since } });
  if (recent >= maxPerPhonePerHour) {
    throw new AppError(429, "too many OTP requests for this number, try again later");
  }
};

const loadActiveChallenge = async (challengeId) => {
  const challenge = await OtpChallenge.findById(challengeId).catch(() => null);
  if (!challenge) {
    throw new AppError(404, "challenge not found");
  }
  if (challenge.consumedAt) {
    throw new AppError(400, "this code has already been used, request a new one");
  }
  if (challenge.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, "this code has expired, request a new one");
  }
  return challenge;
};

/**
 * Create a challenge and deliver it — unless the number is a registered bypass number, in
 * which case the fixed code is used and nothing is sent anywhere.
 *
 * The response shape is identical for bypass, new, and existing numbers on purpose: an
 * unauthenticated caller must not be able to tell registered numbers from unregistered ones.
 */
export const issueChallenge = async ({ phone, channel = DEFAULT_CHANNEL }) => {
  const { ttlSeconds, resendCooldownSeconds } = config();
  const bypass = await resolveBypass(phone);

  // A reviewer retrying a demo login should never lock themselves out.
  if (!bypass) {
    await enforceHourlyCap(phone);
  }

  // Resolve the channel BEFORE writing anything, so an unavailable channel fails cleanly
  // rather than leaving an undeliverable challenge behind.
  const target = bypass ? null : getChannel(channel);

  const code = bypass ? bypass.code : generateCode();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const challenge = await OtpChallenge.create({
    phone,
    codeCipher: seal(code),
    isBypass: Boolean(bypass),
    expiresAt,
  });

  if (target) {
    try {
      const result = await target.send({ to: phone, code });
      await recordDelivery(challenge, target.name, result, null);
    } catch (err) {
      await recordDelivery(challenge, target.name, null, err);
      throw err;
    }
  } else {
    appLogger.info(`Bypass challenge issued for ${phone} (no message sent)`, "OTP");
  }

  return {
    challengeId: challenge._id.toString(),
    channel: target ? target.name : null,
    expiresInSeconds: secondsUntil(expiresAt),
    resendAvailableInSeconds: bypass ? 0 : resendCooldownSeconds,
  };
};

/**
 * Re-deliver the SAME code, optionally on a different channel. One challenge, many delivery
 * attempts — the user never sees two competing codes, and expiry/attempt state stays in
 * one place.
 */
export const resendChallenge = async ({ challengeId, channel = DEFAULT_CHANNEL }) => {
  const { resendCooldownSeconds } = config();
  const challenge = await loadActiveChallenge(challengeId);

  // A bypass code was never sent and never will be; report success without touching a channel.
  if (challenge.isBypass) {
    return { challengeId, channel: null, delivered: false, resendAvailableInSeconds: 0 };
  }

  const last = lastDeliveryAt(challenge);
  if (last) {
    const elapsed = (Date.now() - last.getTime()) / 1000;
    if (elapsed < resendCooldownSeconds) {
      throw new AppError(
        429,
        `please wait ${Math.ceil(resendCooldownSeconds - elapsed)}s before resending`
      );
    }
  }

  const target = getChannel(channel);
  const code = open(challenge.codeCipher);

  try {
    const result = await target.send({ to: challenge.phone, code });
    challenge.resendCount += 1;
    await recordDelivery(challenge, target.name, result, null);
  } catch (err) {
    await recordDelivery(challenge, target.name, null, err);
    throw err;
  }

  return {
    challengeId,
    channel: target.name,
    delivered: true,
    resendAvailableInSeconds: resendCooldownSeconds,
  };
};

/**
 * Check a submitted code. On success the challenge is consumed so it can never be replayed.
 * Returns the verified phone plus the bypass entry (if any) — deciding what to do with a
 * verified phone is the auth service's job, not this module's.
 */
export const verifyChallenge = async ({ challengeId, code }) => {
  const { maxAttempts } = config();
  const challenge = await loadActiveChallenge(challengeId);

  if (typeof code !== "string" || !code.trim()) {
    throw new AppError(400, "code is required");
  }

  let expected;
  try {
    expected = open(challenge.codeCipher);
  } catch {
    // Tampered ciphertext or a rotated key — unusable either way.
    throw new AppError(400, "this code is no longer valid, request a new one");
  }

  if (!safeEqual(code.trim(), expected)) {
    challenge.attempts += 1;
    // Burn the challenge once attempts run out, so a dead challenge can't be ground down.
    if (challenge.attempts >= maxAttempts) {
      challenge.consumedAt = new Date();
      await challenge.save();
      throw new AppError(401, "too many incorrect attempts, request a new code");
    }
    await challenge.save();
    throw new AppError(401, `incorrect code, ${maxAttempts - challenge.attempts} attempts remaining`);
  }

  challenge.consumedAt = new Date();
  await challenge.save();

  const bypass = challenge.isBypass ? await BypassNumber.findOne({ phone: challenge.phone }) : null;

  return { phone: challenge.phone, isBypass: challenge.isBypass, bypass };
};
