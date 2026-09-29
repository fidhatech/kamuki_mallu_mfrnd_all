import mongoose from "mongoose";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { requireUsableMedia } from "./storageService.js";
import { validateTimeSlots } from "./pricingScheduleService.js";
import { AppError } from "../utils/AppError.js";
import { acceptsAudioCalls, acceptsVideoCalls, serializeAvailability } from "../utils/availability.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

const ACCESS_MODES = ["open", "subscribers_only"];
const GENDERS = ["female", "male", "other"];
const MIN_AGE_YEARS = 18;

// Earnings by stream. Each is the credit half of a debit/credit pair written by
// walletService, so summing them is the creator's gross earnings for that feature.
const EARNING_TYPES = {
  calls: "call_credit",
  chat: "chat_credit",
  content: "content_credit",
  subscriptions: "subscription_credit",
};

export const ageFrom = (dateOfBirth) => {
  if (!dateOfBirth) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) {
    age -= 1;
  }
  return age;
};

/** Every creator has a profile row; provisioning creates one, but never assume it. */
export const getOrCreateProfile = async (userId) => {
  // Mongoose attaches `$set: { updatedAt: now }` to any findOneAndUpdate on a timestamped
  // schema, even with only $setOnInsert specified — so an unconditional upsert here would
  // bump updatedAt on every read and desync admin list pagination, which sorts on it.
  // Check for the existing document first; only fall back to upsert to create a new one.
  const existing = await ServiceProviderProfile.findOne({ userId });
  if (existing) return existing;
  return ServiceProviderProfile.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId } },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
  );
};

/** The creator's own view: everything, including a DOB and an unapproved photo. */
export const serializeOwnProfile = (profile, user) => ({
  userId: profile.userId.toString(),
  name: user?.name ?? null,
  displayName: profile.displayName ?? null,
  bio: profile.bio ?? null,
  profilePhotoId: profile.profilePhotoId ? profile.profilePhotoId.toString() : null,
  coverPhotoId: profile.coverPhotoId ? profile.coverPhotoId.toString() : null,
  gender: profile.gender ?? null,
  dateOfBirth: profile.dateOfBirth ?? null,
  age: ageFrom(profile.dateOfBirth),
  languages: profile.languages ?? [],
  categories: profile.categories ?? [],
  pricing: {
    audioPerMinute: profile.pricing.audioPerMinute,
    videoPerMinute: profile.pricing.videoPerMinute,
    chatPerMinute: profile.pricing.chatPerMinute,
    subscriptionWeekly: profile.pricing.subscriptionWeekly,
    // Explicit per-field spreading, not {...s.toObject()} — a stray Mongoose subdocument
    // _id or internal key must never leak into the API response.
    timeSlots: (profile.pricing.timeSlots ?? []).map((s) => ({
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      ...(s.audioPerMinute !== undefined ? { audioPerMinute: s.audioPerMinute } : {}),
      ...(s.videoPerMinute !== undefined ? { videoPerMinute: s.videoPerMinute } : {}),
      ...(s.chatPerMinute !== undefined ? { chatPerMinute: s.chatPerMinute } : {}),
    })),
  },
  access: {
    audio: profile.access.audio,
    video: profile.access.video,
    chat: profile.access.chat,
  },
  availability: serializeAvailability(profile.availability),
  verification: {
    state: profile.verification.state,
    voiceSampleId: profile.verification.voiceSampleId
      ? profile.verification.voiceSampleId.toString()
      : null,
    reviewedAt: profile.verification.reviewedAt ?? null,
    rejectionReason: profile.verification.rejectionReason ?? null,
  },
  stats: {
    subscriberCount: profile.stats.subscriberCount,
    contentCount: profile.stats.contentCount,
    totalEarnedCredits: profile.stats.totalEarnedCredits,
  },
  onboarded: profile.onboarded,
  updatedAt: profile.updatedAt ?? null,
});

export const getOwnProfile = async (userId) => {
  const [profile, user] = await Promise.all([getOrCreateProfile(userId), User.findById(userId)]);
  return serializeOwnProfile(profile, user);
};

const assertOwnedMedia = async (mediaId, ownerId, kind) => {
  requireObjectId(mediaId, `${kind} id`);
  await requireUsableMedia(mediaId, ownerId, kind);
};

const assertStringArray = (value, label) => {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) {
    throw new AppError(400, `${label} must be an array of non-empty strings`);
  }
  return value.map((v) => v.trim().toLowerCase());
};

export const updateProfile = async (userId, body) => {
  const update = {};

  if (body.displayName !== undefined) {
    if (typeof body.displayName !== "string" || body.displayName.trim().length === 0) {
      throw new AppError(400, "displayName must be a non-empty string");
    }
    if (body.displayName.trim().length > 80) {
      throw new AppError(400, "displayName must be at most 80 characters");
    }
    update.displayName = body.displayName.trim();
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== "string") throw new AppError(400, "bio must be a string");
    if (body.bio.length > 500) throw new AppError(400, "bio must be at most 500 characters");
    update.bio = body.bio.trim();
  }

  if (body.gender !== undefined) {
    if (!GENDERS.includes(body.gender)) {
      throw new AppError(400, `gender must be one of: ${GENDERS.join(", ")}`);
    }
    update.gender = body.gender;
  }

  if (body.dateOfBirth !== undefined) {
    const dob = new Date(body.dateOfBirth);
    if (Number.isNaN(dob.getTime())) throw new AppError(400, "dateOfBirth must be a valid date");
    const age = ageFrom(dob);
    if (age < MIN_AGE_YEARS) {
      throw new AppError(400, `creators must be at least ${MIN_AGE_YEARS}`);
    }
    if (age > 120) throw new AppError(400, "dateOfBirth must be a valid date");
    update.dateOfBirth = dob;
  }

  if (body.languages !== undefined) update.languages = assertStringArray(body.languages, "languages");
  if (body.categories !== undefined)
    update.categories = assertStringArray(body.categories, "categories");

  // A photo must exist, belong to this creator, and have a confirmed upload. Whether it is
  // APPROVED gates who may view it (storageService), not whether it may be attached —
  // moderation happens after submission, so requiring approval here would be a deadlock.
  if (body.profilePhotoId !== undefined) {
    await assertOwnedMedia(body.profilePhotoId, userId, "profile_photo");
    update.profilePhotoId = body.profilePhotoId;
  }
  if (body.coverPhotoId !== undefined) {
    await assertOwnedMedia(body.coverPhotoId, userId, "cover_photo");
    update.coverPhotoId = body.coverPhotoId;
  }

  if (Object.keys(update).length === 0) {
    throw new AppError(400, "provide at least one field to update");
  }

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate({ userId }, update, {
    returnDocument: "after",
    runValidators: true,
  });

  return serializeOwnProfile(profile, await User.findById(userId));
};

const PRICE_FIELDS = ["audioPerMinute", "videoPerMinute", "chatPerMinute", "subscriptionWeekly"];

export const updatePricing = async (userId, body) => {
  const update = {};

  for (const field of PRICE_FIELDS) {
    if (body[field] === undefined) continue;
    // Integers only: credits are whole units, and walletService rejects a fractional
    // amount — so a 2.5/minute rate would not fail here, it would fail every billing tick.
    if (!Number.isInteger(body[field]) || body[field] < 0) {
      throw new AppError(400, `${field} must be a non-negative integer number of credits`);
    }
    update[`pricing.${field}`] = body[field];
  }

  if (Object.keys(update).length === 0) {
    throw new AppError(400, `provide at least one of: ${PRICE_FIELDS.join(", ")}`);
  }

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate({ userId }, update, {
    returnDocument: "after",
    runValidators: true,
  });

  return serializeOwnProfile(profile, await User.findById(userId));
};

export const updatePricingSchedule = async (userId, body) => {
  if (body.timeSlots === undefined) {
    throw new AppError(400, "provide timeSlots (an array — [] clears the schedule)");
  }
  const normalized = validateTimeSlots(body.timeSlots);

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId },
    { "pricing.timeSlots": normalized },
    { returnDocument: "after", runValidators: true }
  );

  return serializeOwnProfile(profile, await User.findById(userId));
};

export const updateAccess = async (userId, body) => {
  const update = {};

  for (const feature of ["audio", "video", "chat"]) {
    if (body[feature] === undefined) continue;
    if (!ACCESS_MODES.includes(body[feature])) {
      throw new AppError(400, `${feature} access must be one of: ${ACCESS_MODES.join(", ")}`);
    }
    update[`access.${feature}`] = body[feature];
  }

  if (Object.keys(update).length === 0) {
    throw new AppError(400, "provide at least one of: audio, video, chat");
  }

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate({ userId }, update, {
    returnDocument: "after",
    runValidators: true,
  });

  return serializeOwnProfile(profile, await User.findById(userId));
};

const AVAILABILITY_FLAGS = ["acceptingCalls", "acceptingAudioCalls", "acceptingVideoCalls", "acceptingChats"];

/**
 * A per-type flag (`acceptingAudioCalls` / `acceptingVideoCalls`) sets just that call type.
 * `acceptingCalls` on its own — what older app builds and the admin override send — sets both;
 * sent alongside a per-type flag it's ignored, since the per-type one is the precise answer.
 * The stored `acceptingCalls` is then recomputed as "either type", so readers that only know
 * the combined flag still see the truth.
 */
export const updateAvailability = async (userId, body) => {
  for (const flag of AVAILABILITY_FLAGS) {
    if (body[flag] !== undefined && typeof body[flag] !== "boolean") {
      throw new AppError(400, `${flag} must be a boolean`);
    }
  }
  if (AVAILABILITY_FLAGS.every((flag) => body[flag] === undefined)) {
    throw new AppError(400, `provide at least one of: ${AVAILABILITY_FLAGS.join(", ")}`);
  }

  const current = (await getOrCreateProfile(userId)).availability;
  const perType = body.acceptingAudioCalls !== undefined || body.acceptingVideoCalls !== undefined;
  const audio = perType
    ? (body.acceptingAudioCalls ?? acceptsAudioCalls(current))
    : (body.acceptingCalls ?? acceptsAudioCalls(current));
  const video = perType
    ? (body.acceptingVideoCalls ?? acceptsVideoCalls(current))
    : (body.acceptingCalls ?? acceptsVideoCalls(current));

  const update = {
    "availability.acceptingAudioCalls": audio,
    "availability.acceptingVideoCalls": video,
    "availability.acceptingCalls": audio || video,
  };
  if (body.acceptingChats !== undefined) update["availability.acceptingChats"] = body.acceptingChats;

  const profile = await ServiceProviderProfile.findOneAndUpdate({ userId }, update, {
    returnDocument: "after",
    runValidators: true,
  });

  return serializeOwnProfile(profile, await User.findById(userId));
};

/**
 * Marks the signup wizard's pricing + availability steps done. One-way and idempotent — a
 * creator revisiting Rates & Access later never un-sets this, since nothing about the
 * onboarding gate should re-trigger just because they changed a rate.
 */
export const completeOnboarding = async (userId) => {
  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId },
    { onboarded: true },
    { returnDocument: "after" }
  );
  return serializeOwnProfile(profile, await User.findById(userId));
};

/**
 * Attach (or replace) the creator's voice sample.
 *
 * Under default-allow this records the sample and NOTHING else — it deliberately does not
 * touch `verification.state`. A live creator who updates their sample stays live, and a
 * creator an admin has suspended cannot un-suspend themselves by re-uploading. Only an
 * admin moves that state, in either direction.
 */
export const submitVerification = async (userId, { voiceSampleId }) => {
  if (!voiceSampleId) throw new AppError(400, "voiceSampleId is required");
  await assertOwnedMedia(voiceSampleId, userId, "voice_sample");

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId },
    { "verification.voiceSampleId": voiceSampleId },
    { returnDocument: "after", runValidators: true }
  );

  return serializeOwnProfile(profile, await User.findById(userId));
};

export const getEarnings = async (userId, { cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);
  // req.user.id is a string; $match compares ObjectIds strictly, so cast once here.
  const ownerId = new mongoose.Types.ObjectId(String(userId));

  const [wallet, sums, page] = await Promise.all([
    Wallet.findOne({ userId: ownerId }),
    WalletTransaction.aggregate([
      { $match: { userId: ownerId, type: { $in: Object.values(EARNING_TYPES) } } },
      { $group: { _id: "$type", total: { $sum: "$amount" } } },
    ]),
    paginate(WalletTransaction, { userId: ownerId }, { cursor, limit: pageSize }),
  ]);

  const totalByType = new Map(sums.map((row) => [row._id, row.total]));
  const totals = Object.fromEntries(
    Object.entries(EARNING_TYPES).map(([label, type]) => [label, totalByType.get(type) ?? 0])
  );
  totals.total = Object.values(totals).reduce((a, b) => a + b, 0);

  return {
    balance: wallet ? wallet.balance : 0,
    totals,
    transactions: page.rows.map((t) => ({
      id: t._id.toString(),
      type: t.type,
      amount: t.amount,
      balanceAfter: t.balanceAfter,
      reference: t.reference ?? null,
      createdAt: t.createdAt,
    })),
    nextCursor: page.nextCursor,
  };
};

/** Legacy `PATCH /api/provider/rate`, kept so the test-frontend keeps working. */
export const setLegacyRates = async (userId, { ratePerMinuteAudio, ratePerMinuteVideo }) => {
  const body = {};
  if (ratePerMinuteAudio !== undefined) body.audioPerMinute = ratePerMinuteAudio;
  if (ratePerMinuteVideo !== undefined) body.videoPerMinute = ratePerMinuteVideo;

  if (Object.keys(body).length === 0) {
    throw new AppError(400, "provide ratePerMinuteAudio and/or ratePerMinuteVideo");
  }

  const profile = await updatePricing(userId, body);

  return {
    ratePerMinuteAudio: profile.pricing.audioPerMinute,
    ratePerMinuteVideo: profile.pricing.videoPerMinute,
  };
};
