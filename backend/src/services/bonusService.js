import crypto from "node:crypto";
import mongoose from "mongoose";
import BonusSettings from "../models/BonusSettings.js";
import { accountApp, legacyClientApp } from "../utils/clientApp.js";
import SignupBonusClaim from "../models/SignupBonusClaim.js";
import CoinGrant from "../models/CoinGrant.js";
import User from "../models/User.js";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { applyTransaction } from "./walletService.js";
import { notifyCoinsChanged } from "./pushService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";

// Free coins, three ways: a welcome bonus every new account gets automatically, an admin grant
// (one account, a picked list, everyone in a role, or a segment), and an admin removal with a
// reason. Every change goes through walletService.applyTransaction like all money, carries the
// admin's message on the ledger row, and pushes the recipient.

const ROLES = ["user", "service_provider"];
const SEGMENTS = ["joined_within", "never_topped_up", "no_spend_within"];
const SPEND_TYPES = ["call_debit", "chat_debit", "content_debit", "subscription_debit"];
const MAX_AMOUNT = 1_000_000;
const MAX_PICKED = 500;
const BATCH = 500;
const DAY_MS = 86_400_000;

// ── Welcome bonus ─────────────────────────────────────────────────────────

const getSettingsDoc = async () =>
  (await BonusSettings.findOne({ singleton: "singleton" })) ??
  BonusSettings.findOneAndUpdate(
    { singleton: "singleton" },
    { $setOnInsert: { singleton: "singleton" } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

const serializeSettings = (doc) => ({
  signupBonus: {
    user: doc.signupBonus?.user ?? 0,
    service_provider: doc.signupBonus?.service_provider ?? 0,
  },
  signupMessage: doc.signupMessage ?? "Welcome bonus",
  updatedAt: doc.updatedAt ?? null,
});

export const getBonusSettings = async () => serializeSettings(await getSettingsDoc());

export const updateBonusSettings = async (body = {}, adminId) => {
  const set = {};
  if (body.signupBonus !== undefined) {
    if (!body.signupBonus || typeof body.signupBonus !== "object") {
      throw new AppError(400, "signupBonus must be an object");
    }
    for (const role of ROLES) {
      const value = body.signupBonus[role];
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value < 0 || value > MAX_AMOUNT) {
        throw new AppError(400, `signupBonus.${role} must be whole coins from 0 to ${MAX_AMOUNT}`);
      }
      set[`signupBonus.${role}`] = value;
    }
  }
  if (body.signupMessage !== undefined) {
    if (typeof body.signupMessage !== "string" || body.signupMessage.trim().length > 200) {
      throw new AppError(400, "signupMessage must be text of at most 200 characters");
    }
    set.signupMessage = body.signupMessage.trim() || "Welcome bonus";
  }
  if (!Object.keys(set).length) throw new AppError(400, "provide signupBonus and/or signupMessage");
  if (adminId) set.updatedBy = adminId;
  await getSettingsDoc();
  const doc = await BonusSettings.findOneAndUpdate({ singleton: "singleton" }, set, {
    returnDocument: "after",
    runValidators: true,
  });
  return serializeSettings(doc);
};

/**
 * Hashes of every sign-in identity on an account (phone, Google id, Apple id). Hashed so a
 * claim kept after the account is deleted doesn't keep the phone number around.
 */
const identityHashes = (user) => {
  // A member account is per app, so its welcome bonus is too: a member of a second app on the
  // same phone is paid there once. The legacy app keeps the unprefixed form claims were
  // recorded under before the split, so nobody there gets paid twice.
  const app = accountApp(user);
  const scope = app && app !== legacyClientApp() ? `${app}:` : "";
  return [
    user.phone && `${scope}phone:${user.phone}`,
    user.googleId && `${scope}google:${user.googleId}`,
    user.appleId && `${scope}apple:${user.appleId}`,
  ]
    .filter(Boolean)
    .map((id) => crypto.createHash("sha256").update(id).digest("hex"));
};

/**
 * Record that this account's identities have had their welcome bonus, so a later account on
 * the same phone / Google / Apple id (after this one is deleted) isn't paid again. Idempotent.
 */
export const recordSignupBonusClaim = async (user) => {
  const hashes = identityHashes(user);
  if (!hashes.length) return;
  await SignupBonusClaim.bulkWrite(
    hashes.map((identityHash) => ({
      updateOne: {
        filter: { identityHash },
        update: { $setOnInsert: { identityHash, userId: user._id } },
        upsert: true,
      },
    })),
    { ordered: false }
  );
};

/**
 * Credit a brand-new account its welcome bonus. Returns what was given (0 when off). Never
 * throws: a bonus hiccup must not fail a signup — it's logged and the account still exists.
 *
 * Once per person, not once per account: a phone number / Google / Apple account that was
 * paid a welcome bonus before (on an account since deleted) gets nothing the second time.
 */
export const applySignupBonus = async (user) => {
  try {
    const settings = await getSettingsDoc();
    const amount = settings.signupBonus?.[user.role] ?? 0;
    if (!(amount > 0)) return 0;

    // Claim first: the unique index lets exactly one account per identity through, so a
    // re-registration after deleting the account — or two signups racing — gets nothing.
    const hashes = identityHashes(user);
    if (hashes.length) {
      if (await SignupBonusClaim.exists({ identityHash: { $in: hashes } })) {
        appLogger.info(`No welcome bonus for ${user._id}: this identity already had one`, "BONUS");
        return 0;
      }
      try {
        await SignupBonusClaim.insertMany(hashes.map((identityHash) => ({ identityHash, userId: user._id })));
      } catch (err) {
        if (err?.code === 11000) return 0;
        throw err;
      }
    }

    try {
      await applyTransaction(user._id, "signup_bonus", amount, "signup", null, {
        note: settings.signupMessage || "Welcome bonus",
      });
    } catch (err) {
      // Not paid after all — free the identity so it isn't locked out of a bonus it never got.
      await SignupBonusClaim.deleteMany({ identityHash: { $in: hashes }, userId: user._id }).catch(() => {});
      throw err;
    }
    return amount;
  } catch (err) {
    appLogger.error(`Signup bonus failed for ${user._id}`, "BONUS", err);
    return 0;
  }
};

// ── Targets ───────────────────────────────────────────────────────────────

const validateAmount = (amount) => {
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
    throw new AppError(400, `amount must be whole coins from 1 to ${MAX_AMOUNT}`);
  }
};

const validateMessage = (message, { required = false } = {}) => {
  if (message === undefined || message === null || message === "") {
    if (required) throw new AppError(400, "a reason is required");
    return undefined;
  }
  if (typeof message !== "string" || message.trim().length > 200) {
    throw new AppError(400, "message must be text of at most 200 characters");
  }
  return message.trim() || undefined;
};

/** Normalise and validate a target: { mode: users|all|segment, userIds?, roles?, segment? }. */
const normalizeTarget = (target) => {
  if (!target || typeof target !== "object") throw new AppError(400, "target is required");
  const { mode } = target;
  if (mode === "users") {
    const ids = [...new Set((target.userIds ?? []).map(String))];
    if (ids.length < 1 || ids.length > MAX_PICKED) {
      throw new AppError(400, `pick 1 to ${MAX_PICKED} accounts`);
    }
    if (ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) throw new AppError(400, "userIds contains an invalid id");
    return { mode, userIds: ids.map((id) => new mongoose.Types.ObjectId(id)) };
  }
  if (mode !== "all" && mode !== "segment") throw new AppError(400, "target.mode must be users, all or segment");
  const roles = [...new Set(target.roles ?? [])];
  if (!roles.length || roles.some((r) => !ROLES.includes(r))) {
    throw new AppError(400, `target.roles must be one or more of: ${ROLES.join(", ")}`);
  }
  if (mode === "all") return { mode, roles };
  const kind = target.segment?.kind;
  if (!SEGMENTS.includes(kind)) throw new AppError(400, `target.segment.kind must be one of: ${SEGMENTS.join(", ")}`);
  const segment = { kind };
  if (kind !== "never_topped_up") {
    const days = target.segment?.days;
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new AppError(400, "target.segment.days must be a whole number of days from 1 to 3650");
    }
    segment.days = days;
  }
  return { mode, roles, segment };
};

/** The User filter a target resolves to. Admin accounts never match — they have no wallet. */
const recipientFilter = async (target, cutoff) => {
  const filter = { role: { $in: target.mode === "users" ? ROLES : target.roles }, createdAt: { $lte: cutoff } };
  if (target.mode === "users") return { ...filter, _id: { $in: target.userIds } };
  if (target.mode === "all") return filter;
  const { kind, days } = target.segment;
  const since = new Date(cutoff.getTime() - (days ?? 0) * DAY_MS);
  if (kind === "joined_within") return { ...filter, createdAt: { $gte: since, $lte: cutoff } };
  // ponytail: distinct() over the ledger holds every matching id in memory — fine to ~100k
  // accounts; switch to an aggregation $lookup if a segment ever needs to span millions.
  if (kind === "never_topped_up") {
    return { ...filter, _id: { $nin: await WalletTransaction.distinct("userId", { type: "topup" }) } };
  }
  return {
    ...filter,
    _id: { $nin: await WalletTransaction.distinct("userId", { type: { $in: SPEND_TYPES }, createdAt: { $gte: since } }) },
  };
};

/** How many accounts a grant would reach, and what it would cost — before anything moves. */
export const previewGrant = async ({ target, amount } = {}) => {
  const normalized = normalizeTarget(target);
  const recipients = await User.countDocuments(await recipientFilter(normalized, new Date()));
  return { recipients, totalCredits: Number.isInteger(amount) && amount > 0 ? recipients * amount : null };
};

// ── Grants ────────────────────────────────────────────────────────────────

/**
 * Pay every account the grant targets that it hasn't paid yet, in keyset batches, pushing
 * each batch. Safe to call again on a grant that was cut short: anyone whose ledger already
 * carries this grant's reference is skipped.
 */
const runGrant = async (grantId) => {
  const grant = await CoinGrant.findById(grantId);
  const filter = await recipientFilter(grant.target, grant.cutoff);
  const reference = grant._id.toString();
  let lastId = null;

  for (;;) {
    const batch = await User.find({ ...filter, ...(lastId ? { _id: { ...(filter._id ?? {}), $gt: lastId } } : {}) })
      .sort({ _id: 1 })
      .limit(BATCH)
      .select("_id")
      .lean();
    if (!batch.length) break;
    lastId = batch[batch.length - 1]._id;

    const ids = batch.map((u) => u._id);
    const alreadyPaid = new Set(
      (await WalletTransaction.distinct("userId", { reference, userId: { $in: ids } })).map(String)
    );
    const paid = [];
    let failed = 0;
    for (const id of ids) {
      if (alreadyPaid.has(String(id))) continue;
      try {
        await applyTransaction(id, "admin_grant", grant.amount, reference, null, { note: grant.message });
        paid.push(id);
      } catch (err) {
        failed += 1;
        appLogger.error(`Coin grant ${reference} failed for ${id}`, "BONUS", err);
      }
    }

    await CoinGrant.updateOne(
      { _id: grant._id },
      { $inc: { processed: paid.length, failed, totalCredits: paid.length * grant.amount } }
    );
    notifyCoinsChanged({ userIds: paid, amount: grant.amount, message: grant.message });
    if (batch.length < BATCH) break;
  }

  await CoinGrant.updateOne({ _id: grant._id }, { status: "done", finishedAt: new Date() });
};

/** Run in the background; anything unexpected leaves the grant resumable rather than stuck. */
const runInBackground = (grantId) =>
  runGrant(grantId).catch(async (err) => {
    appLogger.error(`Coin grant ${grantId} stopped`, "BONUS", err);
    await CoinGrant.updateOne({ _id: grantId }, { status: "interrupted" }).catch(() => {});
  });

/**
 * Give `amount` coins to every account in `target`. A picked list is paid before this returns;
 * a whole role or a segment runs in the background and the returned grant reports progress.
 */
export const createGrant = async ({ target, amount, message } = {}, adminId) => {
  const normalized = normalizeTarget(target);
  validateAmount(amount);
  const note = validateMessage(message);
  const cutoff = new Date();
  const recipients = await User.countDocuments(await recipientFilter(normalized, cutoff));
  if (!recipients) throw new AppError(400, "no accounts match that target");

  const grant = await CoinGrant.create({
    kind: "grant",
    amount,
    message: note,
    target: normalized,
    cutoff,
    recipients,
    createdBy: adminId,
  });

  if (normalized.mode === "users") await runGrant(grant._id);
  else runInBackground(grant._id);

  return { grant: await serializeGrantById(grant._id), background: normalized.mode !== "users" };
};

/** Pick an interrupted grant back up; anyone it already paid is skipped. */
export const resumeGrant = async (grantId) => {
  if (!mongoose.Types.ObjectId.isValid(grantId)) throw new AppError(400, "invalid grant id");
  const grant = await CoinGrant.findOneAndUpdate(
    { _id: grantId, kind: "grant", status: "interrupted" },
    { status: "running" },
    { returnDocument: "after" }
  );
  if (!grant) throw new AppError(409, "only an interrupted grant can be resumed");
  runInBackground(grant._id);
  return serializeGrantById(grant._id);
};

/** Take coins back from one account, with a reason the account holder sees. Never below zero. */
export const deductCoins = async ({ userId, amount, reason } = {}, adminId) => {
  if (!mongoose.Types.ObjectId.isValid(String(userId))) throw new AppError(400, "userId is required");
  validateAmount(amount);
  const note = validateMessage(reason, { required: true });
  const user = await User.findById(userId).select("role");
  if (!user || !ROLES.includes(user.role)) throw new AppError(404, "account not found");

  const grant = await CoinGrant.create({
    kind: "deduct",
    amount,
    message: note,
    target: { mode: "users", userIds: [user._id] },
    cutoff: new Date(),
    recipients: 1,
    createdBy: adminId,
  });
  try {
    await applyTransaction(user._id, "admin_deduct", -amount, grant._id.toString(), null, { note });
  } catch (err) {
    await CoinGrant.deleteOne({ _id: grant._id });
    if (err instanceof AppError && err.status === 422) {
      const balance = (await Wallet.findOne({ userId: user._id }))?.balance ?? 0;
      throw new AppError(409, `this account only has ${balance} coins`);
    }
    throw err;
  }
  await CoinGrant.updateOne(
    { _id: grant._id },
    { status: "done", processed: 1, totalCredits: amount, finishedAt: new Date() }
  );
  notifyCoinsChanged({ userIds: [user._id], amount, message: note, deducted: true });
  return serializeGrantById(grant._id);
};

// ── History ───────────────────────────────────────────────────────────────

const serializeGrant = (g, adminNames, pickedNames) => ({
  id: g._id.toString(),
  kind: g.kind,
  amount: g.amount,
  message: g.message ?? null,
  target: {
    mode: g.target.mode,
    roles: g.target.roles ?? null,
    segment: g.target.segment?.kind ? { kind: g.target.segment.kind, days: g.target.segment.days ?? null } : null,
    // A handful of names for a picked list, so the history reads "Asha, Ravi +3".
    users:
      g.target.mode === "users"
        ? (g.target.userIds ?? []).slice(0, 3).map((id) => ({ id: id.toString(), name: pickedNames.get(id.toString()) ?? null }))
        : null,
    userCount: g.target.mode === "users" ? (g.target.userIds ?? []).length : null,
  },
  status: g.status,
  recipients: g.recipients,
  processed: g.processed,
  failed: g.failed,
  totalCredits: g.totalCredits,
  createdBy: g.createdBy ? { id: g.createdBy.toString(), name: adminNames.get(g.createdBy.toString()) ?? null } : null,
  createdAt: g.createdAt,
  finishedAt: g.finishedAt ?? null,
});

const namesFor = async (grants) => {
  const adminIds = grants.map((g) => g.createdBy).filter(Boolean);
  const picked = grants.flatMap((g) => (g.target.mode === "users" ? (g.target.userIds ?? []).slice(0, 3) : []));
  const users = await User.find({ _id: { $in: [...adminIds, ...picked] } }).select("name email");
  const byId = new Map(users.map((u) => [u._id.toString(), u.name || u.email]));
  return [byId, byId];
};

const serializeGrantById = async (id) => {
  const g = await CoinGrant.findById(id);
  return serializeGrant(g, ...(await namesFor([g])));
};

export const listGrants = async ({ cursor, limit } = {}) => {
  const page = await paginate(CoinGrant, {}, { cursor, limit: parseLimit(limit), sortField: "createdAt" });
  const names = await namesFor(page.rows);
  return { grants: page.rows.map((g) => serializeGrant(g, ...names)), nextCursor: page.nextCursor };
};

/** Startup: a grant that was mid-run when the process died is resumable, not "running". */
export const markInterruptedGrants = async () =>
  (await CoinGrant.updateMany({ status: "running" }, { status: "interrupted" })).modifiedCount;
