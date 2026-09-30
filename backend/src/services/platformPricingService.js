import PlatformPricing from "../models/PlatformPricing.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { AppError } from "../utils/AppError.js";

// Prices and commission are set by admins only: once platform-wide, and optionally
// overridden per creator, field by field. Each profile carries the EFFECTIVE value in
// `pricing.*` / `commission.*` (override if set, else platform), which is what billing,
// discovery and every serializer already read — so this service is the only writer, and a
// platform change is one updateMany per field over the creators who don't override it.

export const PRICE_FIELDS = ["audioPerMinute", "videoPerMinute", "chatPerMinute", "subscriptionWeekly"];
export const COMMISSION_STREAMS = ["audio", "video", "chat", "subscription", "content"];

/**
 * Split one charge between the platform and the creator. The platform's share rounds UP, so
 * a cut is never under-collected on small amounts: 30% of 5 → platform 2, creator 3.
 * Integer math throughout — credits are whole units.
 */
export const splitCharge = (amount, percent = 0) => {
  const platform = Math.min(amount, Math.floor((amount * percent + 99) / 100));
  return { platform, creator: amount - platform };
};

export const getPlatformPricing = async () =>
  (await PlatformPricing.findOne({ singleton: "singleton" })) ??
  PlatformPricing.findOneAndUpdate(
    { singleton: "singleton" },
    { $setOnInsert: { singleton: "singleton" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

export const serializePlatformPricing = (doc) => ({
  pricing: Object.fromEntries(PRICE_FIELDS.map((f) => [f, doc.pricing?.[f] ?? null])),
  commission: Object.fromEntries(COMMISSION_STREAMS.map((s) => [s, doc.commission?.[s] ?? 0])),
  updatedAt: doc.updatedAt ?? null,
});

const assertPrice = (value, label) => {
  // Integers only: walletService rejects a fractional amount, so a 2.5/minute rate would
  // not fail here, it would fail every billing tick.
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError(400, `${label} must be a non-negative integer number of credits`);
  }
};

const assertPercent = (value, label) => {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new AppError(400, `${label} must be a whole percent from 0 to 100`);
  }
};

const assertObject = (value, label) => {
  if (value !== undefined && (value === null || typeof value !== "object" || Array.isArray(value))) {
    throw new AppError(400, `${label} must be an object`);
  }
};

/** `{ $set, $unset }` pair for one path, where null/undefined means "unset". */
const setOrUnset = (update, path, value) => {
  if (value === null || value === undefined) update.$unset[path] = "";
  else update.$set[path] = value;
};

/**
 * Re-point every creator who doesn't override a field at the platform value. Runs after a
 * platform change and at startup, where it also repairs drift from an interrupted change.
 * `timestamps: false` so a pricing change doesn't reorder the admin's "recently updated" list.
 */
export const syncCreatorsToPlatform = async (platform) => {
  const doc = platform ?? (await getPlatformPricing());
  const ops = [
    ...PRICE_FIELDS.map((f) => [`pricingOverride.${f}`, `pricing.${f}`, doc.pricing?.[f] ?? null]),
    ...COMMISSION_STREAMS.map((s) => [`commissionOverride.${s}`, `commission.${s}`, doc.commission?.[s] ?? 0]),
  ].map(([overridePath, path, value]) => ({
    updateMany: {
      filter: { [overridePath]: null },
      update: value === null ? { $unset: { [path]: "" } } : { $set: { [path]: value } },
      timestamps: false,
    },
  }));
  await ServiceProviderProfile.bulkWrite(ops, { ordered: false });
};

export const updatePlatformPricing = async (body = {}, adminId) => {
  assertObject(body.pricing, "pricing");
  assertObject(body.commission, "commission");
  const update = { $set: {}, $unset: {} };

  for (const f of PRICE_FIELDS) {
    const value = body.pricing?.[f];
    if (value === undefined) continue;
    if (value !== null) assertPrice(value, f);
    setOrUnset(update, `pricing.${f}`, value);
  }
  for (const s of COMMISSION_STREAMS) {
    const value = body.commission?.[s];
    if (value === undefined) continue;
    assertPercent(value, `commission.${s}`);
    update.$set[`commission.${s}`] = value;
  }

  if (!Object.keys(update.$set).length && !Object.keys(update.$unset).length) {
    throw new AppError(400, `provide pricing (${PRICE_FIELDS.join(", ")}) and/or commission (${COMMISSION_STREAMS.join(", ")})`);
  }
  if (adminId) update.$set.updatedBy = adminId;
  if (!Object.keys(update.$unset).length) delete update.$unset;

  await getPlatformPricing();
  const doc = await PlatformPricing.findOneAndUpdate({ singleton: "singleton" }, update, {
    returnDocument: "after",
    runValidators: true,
  });
  await syncCreatorsToPlatform(doc);
  return serializePlatformPricing(doc);
};

/** Effective pricing + commission for a brand-new profile (nested, safe for create and $setOnInsert). */
export const platformDefaultsForNewProfile = async () => {
  const doc = await getPlatformPricing();
  const pricing = {};
  for (const f of PRICE_FIELDS) {
    if (doc.pricing?.[f] !== null && doc.pricing?.[f] !== undefined) pricing[f] = doc.pricing[f];
  }
  const commission = Object.fromEntries(COMMISSION_STREAMS.map((s) => [s, doc.commission?.[s] ?? 0]));
  return { pricing, commission };
};

/**
 * Admin override for one creator. Each field is an integer (override) or null (drop the
 * override and follow the platform again). Prices sit flat on the body — the shape this
 * endpoint always had — and commission goes under `commission`.
 */
export const setCreatorPricing = async (creatorId, body = {}) => {
  assertObject(body.commission, "commission");
  const platform = await getPlatformPricing();
  const update = { $set: {}, $unset: {} };

  for (const f of PRICE_FIELDS) {
    const value = body[f];
    if (value === undefined) continue;
    if (value !== null) assertPrice(value, f);
    setOrUnset(update, `pricingOverride.${f}`, value);
    setOrUnset(update, `pricing.${f}`, value ?? platform.pricing?.[f] ?? null);
  }
  for (const s of COMMISSION_STREAMS) {
    const value = body.commission?.[s];
    if (value === undefined) continue;
    if (value !== null) assertPercent(value, `commission.${s}`);
    setOrUnset(update, `commissionOverride.${s}`, value);
    update.$set[`commission.${s}`] = value ?? platform.commission?.[s] ?? 0;
  }

  if (!Object.keys(update.$set).length && !Object.keys(update.$unset).length) {
    throw new AppError(400, `provide at least one of: ${PRICE_FIELDS.join(", ")}, commission`);
  }
  if (!Object.keys(update.$unset).length) delete update.$unset;

  return ServiceProviderProfile.findOneAndUpdate({ userId: creatorId }, update, {
    returnDocument: "after",
    runValidators: true,
  });
};

/** What the admin's creator page needs beyond the public profile: overrides and the cut. */
export const serializeAdminPricing = (profile) => ({
  pricingOverride: Object.fromEntries(PRICE_FIELDS.map((f) => [f, profile.pricingOverride?.[f] ?? null])),
  commission: Object.fromEntries(COMMISSION_STREAMS.map((s) => [s, profile.commission?.[s] ?? 0])),
  commissionOverride: Object.fromEntries(
    COMMISSION_STREAMS.map((s) => [s, profile.commissionOverride?.[s] ?? null])
  ),
});

/** A creator's effective commission for one stream, read at the moment money moves. */
export const commissionFor = async (creatorId, stream, session = null) => {
  const profile = await ServiceProviderProfile.findOne({ userId: creatorId }, "commission").session(session);
  return profile?.commission?.[stream] ?? 0;
};
