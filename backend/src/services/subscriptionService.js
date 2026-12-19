import mongoose from "mongoose";
import Subscription from "../models/Subscription.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";
import ContentUnlock from "../models/ContentUnlock.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { applyTransaction } from "./walletService.js";
import { commissionFor, periodDaysOf, splitCharge } from "./platformPricingService.js";
import { assertAccess, findActiveSubscription } from "./accessService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";
import { notifyNewSubscriber, notifySubscriptionExpiring } from "./pushService.js";

// How long a payment buys is admin-set per creator (profile.subscriptionPeriodDays, a week by
// default) and snapshotted onto the subscription at purchase.
const periodMs = (days) => days * 86_400_000;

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
  periodDays: sub.periodDays ?? 7,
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

const moveCredits = async ({ userId, creatorId, amount, creatorCredits, reference, session }) => {
  // A free subscription moves no money at all: applyTransaction rejects a zero amount, and
  // writing two no-op ledger rows would be noise in the creator's earnings anyway.
  if (amount === 0) return;
  // The subscriber pays the full price; the creator is credited net of the platform's cut.
  await applyTransaction(userId, "subscription_debit", -amount, reference, session);
  if (creatorCredits > 0) {
    await applyTransaction(creatorId, "subscription_credit", creatorCredits, reference, session);
  }
};

/** The creator's share of a subscription price, at the commission in force right now. */
const creatorCreditsFor = async (creatorId, priceCredits) =>
  splitCharge(priceCredits, await commissionFor(creatorId, "subscription")).creator;

/** An unpriced subscription (no platform price, no override) cannot be bought. */
const requirePrice = (profile) => {
  const price = profile?.pricing?.subscriptionWeekly;
  if (price === null || price === undefined) {
    throw new AppError(409, "subscriptions to this creator are not available yet");
  }
  return price;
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
  const priceCredits = requirePrice(profile);
  const creatorCredits = await creatorCreditsFor(creatorId, priceCredits);
  const periodDays = periodDaysOf(profile);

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
            creatorCredits,
            periodDays,
            startedAt: now,
            expiresAt: new Date(now.getTime() + periodMs(periodDays)),
          },
        ],
        { session }
      );

      await moveCredits({
        userId,
        creatorId,
        amount: priceCredits,
        creatorCredits,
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

  // After the commit, never inside it, and not awaited: a push must not hold up or fail a
  // purchase that already happened.
  notifyNewSubscriber({ creatorId, userId, subscriptionId: subscription._id });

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
  const priceCredits = requirePrice(profile);
  const creatorCredits = await creatorCreditsFor(sub.creatorId, priceCredits);
  // Like the price, the period is today's, not the one the subscription started on.
  const periodDays = periodDaysOf(profile);

  // Extend from the current expiry when still inside the period, so renewing early never
  // loses paid-for days; restart from now when it has already lapsed.
  const base = Math.max(Date.now(), sub.expiresAt.getTime());
  const expiresAt = new Date(base + periodMs(periodDays));

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      await expireLapsed(userId, sub.creatorId, session);

      await Subscription.updateOne(
        { _id: sub._id },
        {
          status: "active",
          priceCredits,
          creatorCredits,
          periodDays,
          expiresAt,
          $unset: { cancelledAt: "", expiryNotifiedAt: "" },
        },
        { session }
      );

      await moveCredits({
        userId,
        creatorId: sub.creatorId,
        amount: priceCredits,
        creatorCredits,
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

/**
 * Lifetime spend, per subscriber, across every stream — not just the current subscription
 * price, which is only ever a snapshot of the *latest* period (a renewal overwrites it in
 * place, so it cannot say what was paid historically or how many times).
 *
 * Subscriptions and calls/chat have no counterparty field on WalletTransaction to group by
 * directly (see the model — `reference` is the only link), so each stream is resolved by
 * first finding *this creator's* records for these users, then summing the wallet debits
 * whose `reference` points at one of those records. That reference never changes across a
 * renewal (renew updates the same Subscription document), so counting those debits also
 * gives the exact number of times a user has (re)subscribed — first payment included.
 *
 * Content is simpler: `ContentUnlock` already carries `creatorId` and a snapshot `pricePaid`
 * directly, no join needed. The one gap: a *timed* unlock that is re-bought after expiring
 * updates its own row rather than adding one, so a subscriber who has re-bought the same
 * timed post can be marginally undercounted there — every other stream is exact.
 *
 * `asCreator` answers the creator's own question instead — what they EARNED from each fan —
 * by summing the creator's `*_credit` rows (net of the platform's cut) rather than the fan's
 * debits. Creators are never shown what a fan paid.
 */
const spendBreakdownByUser = async (creatorId, userIds, { asCreator = false } = {}) => {
  if (userIds.length === 0) return new Map();
  const userObjectIds = userIds.map((id) => new mongoose.Types.ObjectId(id));

  const [subs, calls, chats, contentRows] = await Promise.all([
    Subscription.find({ creatorId, userId: { $in: userIds } }).select("_id userId"),
    Call.find({ providerId: creatorId, callerId: { $in: userIds } }).select("_id callerId"),
    ChatSession.find({ creatorId, userId: { $in: userIds } }).select("_id userId"),
    ContentUnlock.aggregate([
      { $match: { creatorId: new mongoose.Types.ObjectId(creatorId), userId: { $in: userObjectIds } } },
      {
        $group: {
          _id: "$userId",
          total: { $sum: asCreator ? { $ifNull: ["$creatorCredits", "$pricePaid"] } : "$pricePaid" },
        },
      },
    ]),
  ]);

  const sumDebits = async (type, refs) => {
    if (refs.length === 0) return [];
    return WalletTransaction.aggregate([
      { $match: { type, userId: { $in: userObjectIds }, reference: { $in: refs } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]);
  };

  // The creator's credit rows all carry the creator's own userId, so they're grouped by
  // reference and mapped back to the fan through the record the reference points at.
  const sumCredits = async (type, records, fanOf) => {
    if (records.length === 0) return [];
    const fanByRef = new Map(records.map((r) => [r._id.toString(), fanOf(r).toString()]));
    const rows = await WalletTransaction.aggregate([
      {
        $match: {
          type,
          userId: new mongoose.Types.ObjectId(creatorId),
          reference: { $in: [...fanByRef.keys()] },
        },
      },
      { $group: { _id: "$reference", total: { $sum: "$amount" } } },
    ]);
    const byFan = new Map();
    for (const row of rows) {
      const fan = fanByRef.get(row._id);
      byFan.set(fan, (byFan.get(fan) ?? 0) + row.total);
    }
    // Same sign convention as the debit rows, so the caller's negation below applies to both.
    return [...byFan].map(([fan, total]) => ({ _id: fan, total: -total }));
  };

  const [subRows, callRows, chatRows, subCredits, callCredits, chatCredits] = await Promise.all([
    sumDebits("subscription_debit", subs.map((s) => s._id.toString())),
    asCreator ? [] : sumDebits("call_debit", calls.map((c) => c._id.toString())),
    asCreator ? [] : sumDebits("chat_debit", chats.map((c) => c._id.toString())),
    asCreator ? sumCredits("subscription_credit", subs, (s) => s.userId) : [],
    asCreator ? sumCredits("call_credit", calls, (c) => c.callerId) : [],
    asCreator ? sumCredits("chat_credit", chats, (c) => c.userId) : [],
  ]);

  const breakdown = new Map(
    userIds.map((id) => [
      id,
      { subscriptionSpent: 0, subscriptionCount: 0, callSpent: 0, chatSpent: 0, contentSpent: 0 },
    ])
  );
  for (const row of subRows) {
    const entry = breakdown.get(row._id.toString());
    if (entry) {
      // The count always comes from the fan's payments (a 100% cut writes no creator credit).
      entry.subscriptionSpent = asCreator ? 0 : -row.total;
      entry.subscriptionCount = row.count;
    }
  }
  for (const row of subCredits) {
    const entry = breakdown.get(row._id.toString());
    if (entry) entry.subscriptionSpent = -row.total;
  }
  for (const row of [...callRows, ...callCredits]) {
    const entry = breakdown.get(row._id.toString());
    if (entry) entry.callSpent = -row.total;
  }
  for (const row of [...chatRows, ...chatCredits]) {
    const entry = breakdown.get(row._id.toString());
    if (entry) entry.chatSpent = -row.total;
  }
  for (const row of contentRows) {
    const entry = breakdown.get(row._id.toString());
    if (entry) entry.contentSpent = row.total;
  }

  return breakdown;
};

const SUBSCRIBER_SORTS = ["recent", "spend"];
// Safety cap on the full-subscriber scan `topSpenders` and `sort=spend` both need — a
// ranking inherently has to look past whatever page the caller asked for. Cheap at today's
// scale; revisit if a single creator's subscriber count ever approaches this.
const SUBSCRIBER_SCAN_CAP = 2000;

/**
 * The creator's own subscriber list, with what each one has actually spent (every stream,
 * all-time) and how many times they've (re)subscribed — see spendBreakdownByUser.
 * `sort: "spend"` ranks by total spend instead of most-recently-started and, like the admin
 * creator leaderboard, returns a bounded top-N with no `nextCursor` rather than a cursor
 * page — a ranking, not a feed. Either way, `topSpenders` (top 3 over every subscriber, not
 * just the current page or sort) rides along so a creator's biggest fans are never one
 * cursor-page away from invisible.
 */
export const listSubscribers = async (
  creatorId,
  { cursor, limit, sort = "recent" } = {},
  // The creator's own list shows what they earned from each fan; the admin's shows gross spend.
  { asCreator = true } = {}
) => {
  if (!SUBSCRIBER_SORTS.includes(sort)) {
    throw new AppError(400, `sort must be one of: ${SUBSCRIBER_SORTS.join(", ")}`);
  }
  const pageSize = parseLimit(limit);
  const baseFilter = {
    creatorId,
    status: { $in: ["active", "cancelled"] },
    expiresAt: { $gt: new Date() },
  };

  // Computed once against the whole (capped) subscriber set: topSpenders needs it regardless
  // of sort, and "spend" ranks the page from it too, so there is nothing to gain from a
  // second, page-scoped pass.
  // Same order paginate() itself uses (createdAt desc, then _id as the tiebreak) — so if a
  // creator ever has more subscribers than the cap, every page paginate() would produce
  // before the cutoff is still guaranteed to be present in this scan.
  const allRows = await Subscription.find(baseFilter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(SUBSCRIBER_SCAN_CAP);
  const allUserIds = [...new Set(allRows.map((s) => s.userId.toString()))];
  const [users, breakdown] = await Promise.all([
    User.find({ _id: { $in: allUserIds } }),
    spendBreakdownByUser(creatorId, allUserIds, { asCreator }),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const serialize = (sub) => {
    const uid = sub.userId.toString();
    const subscriber = userById.get(uid);
    const spend = breakdown.get(uid) ?? {
      subscriptionSpent: 0,
      subscriptionCount: 0,
      callSpent: 0,
      chatSpent: 0,
      contentSpent: 0,
    };
    const totalSpentCredits =
      spend.subscriptionSpent + spend.callSpent + spend.chatSpent + spend.contentSpent;
    return {
      subscriptionId: sub._id.toString(),
      user: subscriber
        ? { id: subscriber._id.toString(), name: subscriber.name }
        : { id: uid, name: null },
      status: sub.status,
      // A creator sees what they earn per period, never what the fan pays.
      ...(asCreator
        ? { creatorCredits: sub.creatorCredits ?? sub.priceCredits }
        : { priceCredits: sub.priceCredits, creatorCredits: sub.creatorCredits ?? sub.priceCredits }),
      periodDays: sub.periodDays ?? 7,
      startedAt: sub.startedAt,
      expiresAt: sub.expiresAt,
      // How many times this subscription has ever been paid for — the first purchase plus
      // every renewal (see spendBreakdownByUser for why this is exact, not approximate).
      timesSubscribed: spend.subscriptionCount,
      totalSpentCredits,
      spendBreakdown: {
        subscriptions: spend.subscriptionSpent,
        calls: spend.callSpent,
        chat: spend.chatSpent,
        content: spend.contentSpent,
      },
    };
  };

  const allSerialized = allRows.map(serialize);
  const topSpenders = [...allSerialized]
    .sort((a, b) => b.totalSpentCredits - a.totalSpentCredits)
    .slice(0, 3)
    .map(({ user, totalSpentCredits }) => ({ user, totalSpentCredits }));

  if (sort === "spend") {
    const ranked = [...allSerialized].sort(
      (a, b) => b.totalSpentCredits - a.totalSpentCredits
    );
    return { subscribers: ranked.slice(0, pageSize), nextCursor: null, topSpenders };
  }

  const bySubscriptionId = new Map(allSerialized.map((s) => [s.subscriptionId, s]));
  const page = await paginate(Subscription, baseFilter, { cursor, limit: pageSize });
  return {
    // .filter(Boolean) only ever discards something past SUBSCRIBER_SCAN_CAP subscribers —
    // see the comment on that constant.
    subscribers: page.rows.map((sub) => bySubscriptionId.get(sub._id.toString())).filter(Boolean),
    nextCursor: page.nextCursor,
    topSpenders,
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

const expiryWarningMs = () =>
  (Number(process.env.SUBSCRIPTION_EXPIRY_WARNING_HOURS) || 24) * 60 * 60 * 1000;

/**
 * Warn every subscriber whose period ends inside the warning window — cancelled rows too,
 * since they still run to expiry. Nothing auto-renews yet (`autoRenew` is stored, never acted
 * on), so every live row is one that will lapse. Each row is claimed with a conditional update before its push goes out, so two sweeps (a
 * restart, two instances) can never announce the same period twice.
 */
export const notifyExpiringSubscriptions = async () => {
  const now = new Date();
  const candidates = await Subscription.find({
    status: { $in: ["active", "cancelled"] },
    expiresAt: { $gt: now, $lte: new Date(now.getTime() + expiryWarningMs()) },
    expiryNotifiedAt: { $exists: false },
  })
    .select("_id")
    .lean();

  let notified = 0;
  for (const { _id } of candidates) {
    const claimed = await Subscription.findOneAndUpdate(
      { _id, expiryNotifiedAt: { $exists: false } },
      { expiryNotifiedAt: now },
      { returnDocument: "after" }
    );
    if (!claimed) continue;
    notified += 1;
    notifySubscriptionExpiring({
      userId: claimed.userId,
      creatorId: claimed.creatorId,
      subscriptionId: claimed._id,
      expiresAt: claimed.expiresAt,
    });
  }
  return notified;
};
