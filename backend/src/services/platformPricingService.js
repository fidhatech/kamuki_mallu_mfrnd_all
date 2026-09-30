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
/** Timed streams, whose price buys a block of `billingBlockSeconds` (default a minute). */
export const BLOCK_STREAMS = ["audio", "video", "chat"];
export const DEFAULT_BLOCK_SECONDS = 60;
export const DEFAULT_PERIOD_DAYS = 7;
const MAX_PERIOD_DAYS = 365;
const MAX_BLOCK_SECONDS = 86_400;

/**
 * Split one charge between the platform and the creator. The platform's share rounds UP, so
 * a cut is never under-collected on small amounts: 30% of 5 → platform 2, creator 3.
 * Integer math throughout — credits are whole units.
 */
export const splitCharge = (amount, percent = 0) => {
  const platform = Math.min(amount, Math.floor((amount * percent + 99) / 100));
  return { platform, creator: amount - platform };
};

/**
 * What the creator earns from one charge. Creators are only ever shown this — never the price
 * the user pays — on every surface they can reach (sockets, history, their profile).
 */
export const creatorShare = (amount, percent = 0) => (amount === null || amount === undefined ? null : splitCharge(amount, percent).creator);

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
  billingBlockSeconds: Object.fromEntries(
    BLOCK_STREAMS.map((s) => [s, doc.billingBlockSeconds?.[s] ?? DEFAULT_BLOCK_SECONDS])
  ),
  subscriptionPeriodDays: doc.subscriptionPeriodDays ?? DEFAULT_PERIOD_DAYS,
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

const assertBlock = (value, label) => {
  if (!Number.isInteger(value) || value < 1 || value > MAX_BLOCK_SECONDS) {
    throw new AppError(400, `${label} must be a whole number of seconds from 1 to ${MAX_BLOCK_SECONDS}`);
  }
};

const assertPeriod = (value) => {
  if (!Number.isInteger(value) || value < 1 || value > MAX_PERIOD_DAYS) {
    throw new AppError(400, `subscriptionPeriodDays must be a whole number of days from 1 to ${MAX_PERIOD_DAYS}`);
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
    ...BLOCK_STREAMS.map((s) => [
      `billingBlockSecondsOverride.${s}`,
      `billingBlockSeconds.${s}`,
      doc.billingBlockSeconds?.[s] ?? DEFAULT_BLOCK_SECONDS,
    ]),
    ["subscriptionPeriodDaysOverride", "subscriptionPeriodDays", doc.subscriptionPeriodDays ?? DEFAULT_PERIOD_DAYS],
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
  assertObject(body.billingBlockSeconds, "billingBlockSeconds");
  const update = { $set: {}, $unset: {} };

  for (const s of BLOCK_STREAMS) {
    const value = body.billingBlockSeconds?.[s];
    if (value === undefined) continue;
    assertBlock(value, `billingBlockSeconds.${s}`);
    update.$set[`billingBlockSeconds.${s}`] = value;
  }
  if (body.subscriptionPeriodDays !== undefined) {
    assertPeriod(body.subscriptionPeriodDays);
    update.$set.subscriptionPeriodDays = body.subscriptionPeriodDays;
  }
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
    throw new AppError(400, "provide at least one of: pricing, commission, billingBlockSeconds, subscriptionPeriodDays");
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
  const billingBlockSeconds = Object.fromEntries(
    BLOCK_STREAMS.map((s) => [s, doc.billingBlockSeconds?.[s] ?? DEFAULT_BLOCK_SECONDS])
  );
  return {
    pricing,
    commission,
    billingBlockSeconds,
    subscriptionPeriodDays: doc.subscriptionPeriodDays ?? DEFAULT_PERIOD_DAYS,
  };
};

/**
 * Admin override for one creator. Each field is an integer (override) or null (drop the
 * override and follow the platform again). Prices sit flat on the body — the shape this
 * endpoint always had — and commission goes under `commission`.
 */
export const setCreatorPricing = async (creatorId, body = {}) => {
  assertObject(body.commission, "commission");
  assertObject(body.billingBlockSeconds, "billingBlockSeconds");
  const platform = await getPlatformPricing();
  const update = { $set: {}, $unset: {} };

  for (const s of BLOCK_STREAMS) {
    const value = body.billingBlockSeconds?.[s];
    if (value === undefined) continue;
    if (value !== null) assertBlock(value, `billingBlockSeconds.${s}`);
    setOrUnset(update, `billingBlockSecondsOverride.${s}`, value);
    update.$set[`billingBlockSeconds.${s}`] =
      value ?? platform.billingBlockSeconds?.[s] ?? DEFAULT_BLOCK_SECONDS;
  }
  if (body.subscriptionPeriodDays !== undefined) {
    const value = body.subscriptionPeriodDays;
    if (value !== null) assertPeriod(value);
    setOrUnset(update, "subscriptionPeriodDaysOverride", value);
    update.$set.subscriptionPeriodDays = value ?? platform.subscriptionPeriodDays ?? DEFAULT_PERIOD_DAYS;
  }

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
    throw new AppError(
      400,
      `provide at least one of: ${PRICE_FIELDS.join(", ")}, commission, billingBlockSeconds, subscriptionPeriodDays`
    );
  }
  if (!Object.keys(update.$unset).length) delete update.$unset;

  return ServiceProviderProfile.findOneAndUpdate({ userId: creatorId }, update, {
    returnDocument: "after",
    runValidators: true,
  });
};

/** What the admin's creator page needs beyond the public profile: overrides and the cut. */
export const serializeAdminPricing = (profile) => ({
  // The user-facing prices. Admin-only: the creator's own profile carries earningRates instead.
  pricing: Object.fromEntries(PRICE_FIELDS.map((f) => [f, profile.pricing?.[f] ?? null])),
  pricingOverride: Object.fromEntries(PRICE_FIELDS.map((f) => [f, profile.pricingOverride?.[f] ?? null])),
  commission: Object.fromEntries(COMMISSION_STREAMS.map((s) => [s, profile.commission?.[s] ?? 0])),
  commissionOverride: Object.fromEntries(
    COMMISSION_STREAMS.map((s) => [s, profile.commissionOverride?.[s] ?? null])
  ),
  billingBlockSeconds: blocksOf(profile),
  billingBlockSecondsOverride: Object.fromEntries(
    BLOCK_STREAMS.map((s) => [s, profile.billingBlockSecondsOverride?.[s] ?? null])
  ),
  subscriptionPeriodDays: periodDaysOf(profile),
  subscriptionPeriodDaysOverride: profile.subscriptionPeriodDaysOverride ?? null,
});

/** Days one subscription payment to this creator buys — public, like the price label. */
export const periodDaysOf = (profile) => profile?.subscriptionPeriodDays ?? DEFAULT_PERIOD_DAYS;

/** A profile's effective billing block per timed stream — public: clients show "5 / 10 sec". */
export const blocksOf = (profile) =>
  Object.fromEntries(
    BLOCK_STREAMS.map((s) => [s, profile?.billingBlockSeconds?.[s] ?? DEFAULT_BLOCK_SECONDS])
  );

/** A creator's effective commission for one stream, read at the moment money moves. */
export const commissionFor = async (creatorId, stream, session = null) => {
  const profile = await ServiceProviderProfile.findOne({ userId: creatorId }, "commission").session(session);
  return profile?.commission?.[stream] ?? 0;
};
