import { serializeAdminPricing } from "./platformPricingService.js";
import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { isOnline } from "../realtime/presence.js";
import { findCallByUser } from "../realtime/callRegistry.js";
import { findSessionsForUser } from "../realtime/chatRegistry.js";
import {
  listCreators as listCreatorsBase,
  buildCreatorFilter,
  serializeCreator,
} from "./moderationService.js";
import User from "../models/User.js";
import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";
import Content from "../models/Content.js";
import { AppError } from "../utils/AppError.js";
import { requireObjectId } from "../utils/objectId.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { getOwnProfile, getEarnings } from "./providerProfileService.js";
import { listSubscribers } from "./subscriptionService.js";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Every stream a plain user can spend on. Debits are stored as negative amounts (see
// wallet_model.dart's `isCredit` getter and walletService.applyTransaction), so summing them
// gives a negative total — flipped to a positive "spent" figure at the call site.
const SPEND_TYPES = ["call_debit", "chat_debit", "content_debit", "subscription_debit"];

// A leaderboard is inherently a bounded top-N, not an infinite scroll, so it is the one
// creator-listing shape that does not cursor-paginate — see listCreatorsLeaderboard.
const LEADERBOARD_MAX = 50;
// Cap on how many creators' earnings/wallets get computed before ranking. Cheap at platform
// scale today; revisit if the creator base outgrows a single aggregate comfortably covering it.
const LEADERBOARD_CANDIDATE_POOL = 500;

// Same four stream types moderationService.getPlatformStats already sums platform-wide.
const EARNING_TYPES = ["call_credit", "chat_credit", "content_credit", "subscription_credit"];

/** Registry-only, no DB access — cheap enough to call once per row of a paginated list. */
export const getQuickStatus = (creatorId) => {
  const id = creatorId.toString();
  return {
    online: isOnline(id),
    inCall: Boolean(findCallByUser(id)),
    inChat: findSessionsForUser(id).length > 0,
  };
};

/** One Wallet query plus one WalletTransaction aggregate for a whole batch of creator ids —
 * shared by the normal page path and the leaderboard path below so both compute the same
 * numbers the same way. */
const enrichWithMoney = async (ids) => {
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  const [wallets, earningsRows] = await Promise.all([
    Wallet.find({ userId: { $in: ids } }),
    WalletTransaction.aggregate([
      { $match: { userId: { $in: objectIds }, type: { $in: EARNING_TYPES } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ]),
  ]);
  return {
    balanceByUser: new Map(wallets.map((w) => [w.userId.toString(), w.balance])),
    earningsByUser: new Map(earningsRows.map((r) => [r._id.toString(), r.total])),
  };
};

/**
 * `earnings`/`wallet` rank on a number no field in ServiceProviderProfile carries, so they
 * cannot ride the keyset pagination every other creator list uses — a leaderboard is a
 * bounded top-N by nature, not a feed, so returning the whole ranked slice in one response
 * (no cursor) is the right shape here, not a workaround.
 */
const listCreatorsLeaderboard = async ({
  state,
  q,
  category,
  language,
  priceField,
  minPrice,
  maxPrice,
  sort,
  limit,
}) => {
  const filter = await buildCreatorFilter({ state, q, category, language, priceField, minPrice, maxPrice });
  const profiles = await ServiceProviderProfile.find(filter).limit(LEADERBOARD_CANDIDATE_POOL);
  if (profiles.length === 0) return { creators: [], nextCursor: null };

  const ids = profiles.map((p) => p.userId.toString());
  const users = await User.find({ _id: { $in: ids } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const { balanceByUser, earningsByUser } = await enrichWithMoney(ids);

  const key = sort === "earnings" ? "earningsTotal" : "walletBalance";
  const enriched = profiles
    .map((profile) => {
      const uid = profile.userId.toString();
      return {
        ...serializeCreator(profile, userById.get(uid)),
        ...getQuickStatus(uid),
        walletBalance: balanceByUser.get(uid) ?? 0,
        earningsTotal: earningsByUser.get(uid) ?? 0,
      };
    })
    .sort((a, b) => b[key] - a[key]);

  return {
    creators: enriched.slice(0, parseLimit(limit, { fallback: 20, max: LEADERBOARD_MAX })),
    nextCursor: null,
  };
};

/**
 * Every creator, admin view: live status, wallet balance and earnings-to-date layered onto
 * the existing moderation list. Batched, not per-row — one Wallet query and one
 * WalletTransaction aggregate for the whole page, matching how listCreators itself batches
 * the User lookup. `sort: "earnings" | "wallet"` switches to the bounded leaderboard above;
 * anything else stays on the normal cursor-paginated path.
 */
export const listCreatorsEnriched = async ({
  cursor,
  limit,
  state,
  q,
  category,
  language,
  priceField,
  minPrice,
  maxPrice,
  sort,
} = {}) => {
  if (sort === "earnings" || sort === "wallet") {
    return listCreatorsLeaderboard({
      state,
      q,
      category,
      language,
      priceField,
      minPrice,
      maxPrice,
      sort,
      limit,
    });
  }

  const page = await listCreatorsBase({
    cursor,
    limit,
    state,
    q,
    category,
    language,
    priceField,
    minPrice,
    maxPrice,
    sort,
  });
  if (page.creators.length === 0) return page;

  const ids = page.creators.map((c) => c.userId);
  const { balanceByUser, earningsByUser } = await enrichWithMoney(ids);

  return {
    ...page,
    creators: page.creators.map((c) => ({
      ...c,
      ...getQuickStatus(c.userId),
      walletBalance: balanceByUser.get(c.userId) ?? 0,
      earningsTotal: earningsByUser.get(c.userId) ?? 0,
    })),
  };
};

const USER_SORTS = ["recent", "spend"];

const serializeUserRow = (u, balanceByUser, spentByUser) => ({
  id: u._id.toString(),
  name: u.name,
  phone: u.phone ?? null,
  email: u.email ?? null,
  // Which app this member account belongs to (one member account per app per phone).
  app: u.app ?? null,
  profilePhotoId: u.profilePhotoId ? u.profilePhotoId.toString() : null,
  walletBalance: balanceByUser.get(u._id.toString()) ?? 0,
  totalSpentCredits: spentByUser.get(u._id.toString()) ?? 0,
  createdAt: u.createdAt,
});

/**
 * Platform-wide top spenders — the same "leaderboard, not a feed" shape as the creator
 * earnings/wallet leaderboard above, but exact rather than pool-capped: `SPEND_TYPES` debits
 * are only ever posted against a `user` account, so the ledger itself can be aggregated and
 * sorted directly (optionally narrowed to `q`-matching ids first) with no arbitrary candidate
 * cutoff before ranking — unlike `listCreatorsLeaderboard`, which has to pull a bounded pool of
 * `ServiceProviderProfile` docs into memory first because no field there carries earnings.
 */
const parseSpendBound = (raw, name) => {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new AppError(400, `${name} must be a non-negative integer`);
  }
  return n;
};

const listUsersLeaderboard = async ({ q, minSpend, maxSpend, limit } = {}) => {
  const match = { type: { $in: SPEND_TYPES } };
  if (q) {
    const matches = await User.find({
      role: "user",
      $or: [
        { name: { $regex: escapeRegex(q), $options: "i" } },
        { phone: { $regex: escapeRegex(q), $options: "i" } },
      ],
    }).select("_id");
    if (matches.length === 0) return { users: [], nextCursor: null };
    match.userId = { $in: matches.map((u) => u._id) };
  }

  const min = parseSpendBound(minSpend, "minSpend");
  const max = parseSpendBound(maxSpend, "maxSpend");
  if (min !== undefined && max !== undefined && min > max) {
    throw new AppError(400, "minSpend cannot be greater than maxSpend");
  }
  // Debits are stored negative — "spend >= min" is "total <= -min" in that representation,
  // and the bounds flip accordingly.
  const totalRange = {};
  if (min !== undefined) totalRange.$lte = -min;
  if (max !== undefined) totalRange.$gte = -max;

  const spendRows = await WalletTransaction.aggregate([
    { $match: match },
    { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ...(min !== undefined || max !== undefined ? [{ $match: { total: totalRange } }] : []),
    // Debits are negative — most-negative (ascending) is the highest lifetime spend.
    { $sort: { total: 1 } },
    { $limit: parseLimit(limit, { fallback: 20, max: LEADERBOARD_MAX }) },
  ]);
  if (spendRows.length === 0) return { users: [], nextCursor: null };

  const rankedIds = spendRows.map((r) => r._id.toString());
  const [users, wallets] = await Promise.all([
    User.find({ _id: { $in: rankedIds } }),
    Wallet.find({ userId: { $in: rankedIds } }),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const balanceByUser = new Map(wallets.map((w) => [w.userId.toString(), w.balance]));
  const spentByUser = new Map(spendRows.map((r) => [r._id.toString(), -r.total]));

  return {
    // Rank order comes from spendRows (already sorted); a user deleted between the two
    // queries would leave a gap, so filter rather than assume every id resolves.
    users: rankedIds
      .map((id) => userById.get(id))
      .filter(Boolean)
      .map((u) => serializeUserRow(u, balanceByUser, spentByUser)),
    nextCursor: null,
  };
};

/**
 * Every plain `user` account — there was previously no admin view of these at all, only a
 * bare count on the stats dashboard. `q` matches name or phone; sums are exact (each debit
 * type covers a fully-recorded, non-overwritten ledger row — see sessionBillingService,
 * subscriptionService and contentService, all of which run through applyTransaction).
 * `sort: "spend"` switches to the bounded top-spenders leaderboard above; `recent` (default)
 * stays on the normal cursor-paginated path. `minSpend`/`maxSpend` only mean anything against
 * that leaderboard — spend is computed from the wallet ledger, not a field on `User`, so there
 * is no way to range-filter it on the plain cursor-paginated path without denormalising it;
 * rather than silently ignore the filter there, require `sort=spend` explicitly.
 */
export const listUsers = async ({
  cursor,
  limit,
  q,
  minSpend,
  maxSpend,
  sort = "recent",
} = {}) => {
  if (!USER_SORTS.includes(sort)) {
    throw new AppError(400, `sort must be one of: ${USER_SORTS.join(", ")}`);
  }
  if (sort === "spend") return listUsersLeaderboard({ q, minSpend, maxSpend, limit });
  if (minSpend !== undefined || maxSpend !== undefined) {
    throw new AppError(400, "minSpend/maxSpend require sort=spend");
  }

  const filter = { role: "user" };
  if (q) {
    filter.$or = [
      { name: { $regex: escapeRegex(q), $options: "i" } },
      { phone: { $regex: escapeRegex(q), $options: "i" } },
    ];
  }

  const page = await paginate(User, filter, {
    cursor,
    limit: parseLimit(limit),
    sortField: "createdAt",
  });
  if (page.rows.length === 0) return { users: [], nextCursor: page.nextCursor };

  const ids = page.rows.map((u) => u._id.toString());
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  const [wallets, spendRows] = await Promise.all([
    Wallet.find({ userId: { $in: ids } }),
    WalletTransaction.aggregate([
      { $match: { userId: { $in: objectIds }, type: { $in: SPEND_TYPES } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ]),
  ]);
  const balanceByUser = new Map(wallets.map((w) => [w.userId.toString(), w.balance]));
  const spentByUser = new Map(spendRows.map((r) => [r._id.toString(), -r.total]));

  return {
    users: page.rows.map((u) => serializeUserRow(u, balanceByUser, spentByUser)),
    nextCursor: page.nextCursor,
  };
};

export const requireCreatorUser = async (creatorId) => {
  requireObjectId(creatorId, "creator id");
  const user = await User.findById(creatorId);
  if (!user || user.role !== "service_provider") {
    throw new AppError(404, "creator not found");
  }
  return user;
};

/**
 * The exact same numbers a creator sees on their own `GET /api/provider/me/subscribers`
 * (lifetime spend per subscriber, resubscribe count, top 3 spenders) — an admin just asks
 * for a specific creator's rather than reading it off their own token. `listSubscribers`
 * already takes `creatorId` as a plain argument, not something derived from the caller's
 * own session, so this is a thin, validated pass-through rather than a second
 * implementation to keep in sync.
 */
export const getCreatorSubscribers = async (creatorId, { cursor, limit, sort } = {}) => {
  await requireCreatorUser(creatorId);
  return listSubscribers(creatorId, { cursor, limit, sort }, { asCreator: false });
};

export const getLiveStatus = async (creatorId) => {
  await requireCreatorUser(creatorId);
  const id = creatorId.toString();

  let call = null;
  const callEntry = findCallByUser(id);
  if (callEntry) {
    const doc = await Call.findById(callEntry.callId);
    if (doc) {
      call = {
        callId: doc._id.toString(),
        callType: doc.callType,
        status: doc.status,
        startedAt: doc.startedAt,
        minutesBilled: doc.minutesBilled,
        ratePerMinuteSnapshot: doc.ratePerMinuteSnapshot,
        otherPartyId: (
          doc.providerId.toString() === id ? doc.callerId : doc.providerId
        ).toString(),
      };
    }
  }

  let chat = null;
  const [sessionEntry] = findSessionsForUser(id);
  if (sessionEntry) {
    const doc = await ChatSession.findById(sessionEntry.sessionId);
    if (doc) {
      chat = {
        sessionId: doc._id.toString(),
        threadId: doc.threadId.toString(),
        status: doc.status,
        startedAt: doc.startedAt,
        minutesBilled: doc.minutesBilled,
        ratePerMinuteSnapshot: doc.ratePerMinuteSnapshot,
        otherPartyId: (
          doc.creatorId.toString() === id ? doc.userId : doc.creatorId
        ).toString(),
      };
    }
  }

  return { online: isOnline(id), call, chat };
};

/** Totals only — the admin console shows sums, not a full ledger, on this screen. */
export const getCreatorEarnings = async (creatorId) => {
  const { balance, totals } = await getEarnings(creatorId, { limit: 1 });
  return { balance, totals };
};

export const getCreatorDetail = async (creatorId) => {
  const user = await requireCreatorUser(creatorId);
  const [profile, rawProfile, earnings, liveStatus] = await Promise.all([
    getOwnProfile(creatorId),
    ServiceProviderProfile.findOne({ userId: creatorId }),
    getCreatorEarnings(creatorId),
    getLiveStatus(creatorId),
  ]);

  return {
    ...profile,
    ...serializeAdminPricing(rawProfile),
    phone: user.phone ?? null,
    live: profile.verification.state === "approved",
    earnings,
    liveStatus,
  };
};

const TOP_EARNERS_LIMIT = 5;
const DAY_MS = 86_400_000;

/**
 * The all-time creator leaderboard already lives on the Creators page — this is the
 * complementary "who's hot right now" view, windowed to the last 24h so a creator having a
 * good day today surfaces even if they'll never crack the all-time top 50.
 */
const topEarnersToday = async () => {
  const since = new Date(Date.now() - DAY_MS);
  const rows = await WalletTransaction.aggregate([
    { $match: { createdAt: { $gte: since }, type: { $in: EARNING_TYPES } } },
    { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    { $sort: { total: -1 } },
    { $limit: TOP_EARNERS_LIMIT },
  ]);
  if (rows.length === 0) return [];

  const ids = rows.map((r) => r._id.toString());
  const [users, profiles] = await Promise.all([
    User.find({ _id: { $in: ids } }),
    ServiceProviderProfile.find({ userId: { $in: ids } }),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const profileById = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return rows.map((r) => {
    const uid = r._id.toString();
    const user = userById.get(uid);
    const profile = profileById.get(uid);
    return {
      userId: uid,
      name: profile?.displayName ?? user?.name ?? null,
      profilePhotoId: profile?.profilePhotoId ? profile.profilePhotoId.toString() : null,
      earnedToday: r.total,
    };
  });
};

/**
 * When the platform is actually busy, by hour of day, over the last 7 days — combined call
 * and chat volume. Useful for staffing/support timing in a way none of the existing daily
 * trend lines answer (those show *which day*, never *what time of day*). `$hour` reads the
 * stored UTC instant directly, so this is a UTC-hour heatmap, not localised to any one
 * admin's timezone — consistent for every viewer, which matters more here than local color.
 */
const hourlyActivity = async () => {
  const since = new Date(Date.now() - 7 * DAY_MS);
  const [callRows, chatRows] = await Promise.all([
    Call.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $hour: "$createdAt" }, count: { $sum: 1 } } },
    ]),
    ChatSession.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { $hour: "$createdAt" }, count: { $sum: 1 } } },
    ]),
  ]);

  const byHour = new Array(24).fill(0);
  for (const row of callRows) byHour[row._id] += row.count;
  for (const row of chatRows) byHour[row._id] += row.count;
  return byHour.map((count, hour) => ({ hour, count }));
};

/**
 * Derived KPIs on top of `getPlatformStats`'s raw counts — the numbers an ops team actually
 * reasons with (a "per creator" or "per spender" average, a rate) rather than totals alone.
 * `avgCallMinutes`/`avgChatMinutes` only average sessions that actually billed at least a
 * minute — a missed or instantly-rejected call would otherwise drag a "typical call length"
 * figure toward zero and make it meaningless.
 */
const computeKpis = async () => {
  const [
    liveCreators,
    contentTotal,
    takenDownContent,
    earningsRows,
    spendRows,
    callAgg,
    chatAgg,
  ] = await Promise.all([
    ServiceProviderProfile.countDocuments({ "verification.state": "approved" }),
    Content.countDocuments({ deletedAt: null }),
    Content.countDocuments({ moderationState: "rejected", deletedAt: null }),
    WalletTransaction.aggregate([
      { $match: { type: { $in: EARNING_TYPES } } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    WalletTransaction.aggregate([
      { $match: { type: { $in: SPEND_TYPES } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ]),
    Call.aggregate([
      { $match: { minutesBilled: { $gt: 0 } } },
      { $group: { _id: null, avgMinutes: { $avg: "$minutesBilled" } } },
    ]),
    ChatSession.aggregate([
      { $match: { minutesBilled: { $gt: 0 } } },
      { $group: { _id: null, avgMinutes: { $avg: "$minutesBilled" } } },
    ]),
  ]);

  const totalEarnings = earningsRows[0]?.total ?? 0;
  const payingUsers = spendRows.length;
  const totalSpend = -spendRows.reduce((sum, r) => sum + r.total, 0);

  return {
    avgRevenuePerLiveCreator: liveCreators > 0 ? Math.round(totalEarnings / liveCreators) : 0,
    avgSpendPerPayingUser: payingUsers > 0 ? Math.round(totalSpend / payingUsers) : 0,
    contentTakedownRate: contentTotal > 0 ? takenDownContent / contentTotal : 0,
    avgCallMinutes: Math.round((callAgg[0]?.avgMinutes ?? 0) * 10) / 10,
    avgChatMinutes: Math.round((chatAgg[0]?.avgMinutes ?? 0) * 10) / 10,
  };
};

/** Everything the dashboard's "beyond the raw counts" section needs, in one call — computed
 * fresh each time (nothing here is cheap enough to denormalise, but all of it is cheap enough
 * for a dashboard that isn't hit on every page view). */
export const getInsights = async () => {
  const [kpis, topEarners, activity] = await Promise.all([
    computeKpis(),
    topEarnersToday(),
    hourlyActivity(),
  ]);
  return { kpis, topEarnersToday: topEarners, hourlyActivity: activity };
};
