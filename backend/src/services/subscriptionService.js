import mongoose from "mongoose";
import Subscription from "../models/Subscription.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import { applyTransaction } from "./walletService.js";
import { assertAccess, findActiveSubscription } from "./accessService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

const periodDays = () => Number(process.env.SUBSCRIPTION_PERIOD_DAYS) || 7;
const periodMs = () => periodDays() * 86_400_000;

/** A subscription grants access while it is unexpired and not `expired`-labelled. */
const isCurrentlyActive = (sub) =>
  sub.status !== "expired" && sub.expiresAt.getTime() > Date.now();

export const serializeSubscription = (sub, creator, profile) => ({
  id: sub._id.toString(),
  creatorId: sub.creatorId.toString(),
  creator: creator
    ? {
        id: creator._id.toString(),
        name: creator.name,
        displayName: profile?.displayName ?? creator.name,
        profilePhotoId: profile?.profilePhotoId ? profile.profilePhotoId.toString() : null,
      }
    : null,
  status: sub.status,
  // What the client actually needs: status alone is not the answer, because a `cancelled`
  // subscription still grants access until its paid period runs out and an `active` one
  // may already have lapsed.
  active: isCurrentlyActive(sub),
  priceCredits: sub.priceCredits,
  startedAt: sub.startedAt,
  expiresAt: sub.expiresAt,
  autoRenew: sub.autoRenew,
  cancelledAt: sub.cancelledAt ?? null,
});

const withCreator = async (sub) => {
  const [creator, profile] = await Promise.all([
    User.findById(sub.creatorId),
    ServiceProviderProfile.findOne({ userId: sub.creatorId }),
  ]);
  return serializeSubscription(sub, creator, profile);
};

/**
 * Keep the denormalised counter honest by recounting on every write. A countDocuments per
 * subscription change is cheap, and an incremented counter would drift every time a
 * subscription lapsed without a sweeper running.
 */
const recountSubscribers = async (creatorId, session = null) => {
  const subscriberCount = await Subscription.countDocuments({
    creatorId,
    status: { $in: ["active", "cancelled"] },
    expiresAt: { $gt: new Date() },
  }).session(session);

  await ServiceProviderProfile.updateOne(
    { userId: creatorId },
    { "stats.subscriberCount": subscriberCount },
    session ? { session } : {}
  );
};

/**
 * Relabel lapsed rows for this pair before writing a new one.
 *
 * The partial unique index covers `{userId, creatorId}` where status is "active", and
 * expiry is evaluated on read — so a subscription that lapsed at 3am is still labelled
 * "active" and would block the user from ever buying another. This is the targeted,
 * on-demand version of the reporting sweeper, and it runs on the path that cares.
 */
const expireLapsed = async (userId, creatorId, session = null) =>
  Subscription.updateMany(
    { userId, creatorId, status: "active", expiresAt: { $lte: new Date() } },
    { status: "expired" },
    session ? { session } : {}
  );

const moveCredits = async ({ userId, creatorId, amount, reference, session }) => {
  // A free subscription moves no money at all: applyTransaction rejects a zero amount, and
  // writing two no-op ledger rows would be noise in the creator's earnings anyway.
  if (amount === 0) return;
  await applyTransaction(userId, "subscription_debit", -amount, reference, session);
  await applyTransaction(creatorId, "subscription_credit", amount, reference, session);
};

/** Translate the wallet's 422 into the 402 the API contract uses for "out of credits". */
const asPaymentRequired = (err) => {
  if (err instanceof AppError && err.status === 422) {
    return new AppError(402, "insufficient balance");
  }
  return err;
};

export const subscribe = async (userId, { creatorId }) => {
  if (!creatorId) throw new AppError(400, "creatorId is required");
  requireObjectId(creatorId, "creatorId");
  if (String(userId) === String(creatorId)) {
    throw new AppError(400, "you cannot subscribe to yourself");
  }

  // Approval and blocking, from the one place that owns those rules. A subscription is not
  // per-minute, so this asks the `content` feature, which checks reachability only.
  await assertAccess({ userId, creatorId, feature: "content" });

  const existing = await findActiveSubscription(userId, creatorId);
  if (existing) {
    throw new AppError(409, "you already have an active subscription to this creator");
  }

  const profile = await ServiceProviderProfile.findOne({ userId: creatorId });
  const priceCredits = profile.pricing.subscriptionWeekly;

  const now = new Date();
  const session = await mongoose.startSession();
  let subscription;

  try {
    await session.withTransaction(async () => {
      await expireLapsed(userId, creatorId, session);

      const [created] = await Subscription.create(
        [
          {
            userId,
            creatorId,
            status: "active",
            priceCredits,
            startedAt: now,
            expiresAt: new Date(now.getTime() + periodMs()),
          },
        ],
        { session }
      );

      await moveCredits({
        userId,
        creatorId,
        amount: priceCredits,
        reference: created._id.toString(),
        session,
      });
      await recountSubscribers(creatorId, session);

      subscription = created;
    });
  } catch (err) {
    // The partial unique index is the real guard against a double subscribe — two requests
    // racing both pass the read above, and exactly one of them lands.
    if (err?.code === 11000) {
      throw new AppError(409, "you already have an active subscription to this creator");
    }
    throw asPaymentRequired(err);
  } finally {
    await session.endSession();
  }

  return withCreator(subscription);
};

export const listSubscriptions = async (userId, { cursor, limit, status } = {}) => {
  const pageSize = parseLimit(limit);

  const filter = { userId };
  if (status === "active") {
    filter.status = { $in: ["active", "cancelled"] };
    filter.expiresAt = { $gt: new Date() };
  } else if (status !== undefined) {
    throw new AppError(400, 'status, when given, must be "active"');
  }

  const page = await paginate(Subscription, filter, { cursor, limit: pageSize });

  const creatorIds = [...new Set(page.rows.map((s) => s.creatorId.toString()))];
  const [creators, profiles] = await Promise.all([
    User.find({ _id: { $in: creatorIds } }),
    ServiceProviderProfile.find({ userId: { $in: creatorIds } }),
  ]);
  const creatorById = new Map(creators.map((c) => [c._id.toString(), c]));
  const profileByUserId = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    subscriptions: page.rows.map((sub) =>
      serializeSubscription(
        sub,
        creatorById.get(sub.creatorId.toString()),
        profileByUserId.get(sub.creatorId.toString())
      )
    ),
    nextCursor: page.nextCursor,
  };
};

const findOwned = async (userId, subscriptionId) => {
  requireObjectId(subscriptionId, "subscription id");
  const sub = await Subscription.findById(subscriptionId);
  // 404 rather than 403 for someone else's subscription: its existence is not their business.
  if (!sub || sub.userId.toString() !== String(userId)) {
    throw new AppError(404, "subscription not found");
  }
  return sub;
};

export const getSubscription = async (userId, subscriptionId) =>
  withCreator(await findOwned(userId, subscriptionId));

export const cancelSubscription = async (userId, subscriptionId) => {
  const sub = await findOwned(userId, subscriptionId);

  // Cancelling buys no refund and takes nothing away — access runs to expiresAt. All it does
  // is stop the subscription from renewing.
  if (sub.status === "cancelled") return withCreator(sub);
  if (!isCurrentlyActive(sub)) {
    throw new AppError(409, "this subscription has already ended");
  }

  sub.status = "cancelled";
  sub.cancelledAt = new Date();
  sub.autoRenew = false;
  await sub.save();

  await recountSubscribers(sub.creatorId);

  return withCreator(sub);
};

export const renewSubscription = async (userId, subscriptionId) => {
  const sub = await findOwned(userId, subscriptionId);

  await assertAccess({ userId, creatorId: sub.creatorId, feature: "content" });

  const profile = await ServiceProviderProfile.findOne({ userId: sub.creatorId });
  // A renewal is a fresh purchase at TODAY's price, and the row's snapshot moves with it.
  const priceCredits = profile.pricing.subscriptionWeekly;

  // Extend from the current expiry when still inside the period, so renewing early never
  // loses paid-for days; restart from now when it has already lapsed.
  const base = Math.max(Date.now(), sub.expiresAt.getTime());
  const expiresAt = new Date(base + periodMs());

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      await expireLapsed(userId, sub.creatorId, session);

      await Subscription.updateOne(
        { _id: sub._id },
        {
          status: "active",
          priceCredits,
          expiresAt,
          $unset: { cancelledAt: "" },
        },
        { session }
      );

      await moveCredits({
        userId,
        creatorId: sub.creatorId,
        amount: priceCredits,
        reference: sub._id.toString(),
        session,
      });
      await recountSubscribers(sub.creatorId, session);
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(409, "you already have another active subscription to this creator");
    }
    throw asPaymentRequired(err);
  } finally {
    await session.endSession();
  }

  return withCreator(await Subscription.findById(sub._id));
};

/** The creator's own subscriber list. */
export const listSubscribers = async (creatorId, { cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);

  const page = await paginate(
    Subscription,
    {
      creatorId,
      status: { $in: ["active", "cancelled"] },
      expiresAt: { $gt: new Date() },
    },
    { cursor, limit: pageSize }
  );

  const userIds = [...new Set(page.rows.map((s) => s.userId.toString()))];
  const users = await User.find({ _id: { $in: userIds } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    subscribers: page.rows.map((sub) => {
      const subscriber = userById.get(sub.userId.toString());
      return {
        subscriptionId: sub._id.toString(),
        user: subscriber
          ? { id: subscriber._id.toString(), name: subscriber.name }
          : { id: sub.userId.toString(), name: null },
        status: sub.status,
        priceCredits: sub.priceCredits,
        startedAt: sub.startedAt,
        expiresAt: sub.expiresAt,
      };
    }),
    nextCursor: page.nextCursor,
  };
};

/**
 * Reporting hygiene only — relabels lapsed rows so dashboards read cleanly. Correctness
 * never depends on this having run: every read path evaluates expiry itself.
 */
export const expireLapsedSubscriptions = async () => {
  const result = await Subscription.updateMany(
    { status: "active", expiresAt: { $lte: new Date() } },
    { status: "expired" }
  );
  return result.modifiedCount;
};
