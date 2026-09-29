import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Content from "../models/Content.js";
import Media from "../models/Media.js";
import User from "../models/User.js";
import Subscription from "../models/Subscription.js";
import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

/**
 * Admin moderation is REACTIVE, not a gate.
 *
 * Everything a creator publishes is live the moment it is created — no review queue stands
 * between a signup and a paying user. What an admin has is the ability to take something
 * down after the fact, and to put it back.
 *
 * The `pending` states remain in every enum so a real pre-publication queue can be switched
 * on later without a migration; nothing in this service writes them.
 */

const CREATOR_STATES = ["approved", "rejected", "pending", "unverified"];
const CONTENT_STATES = ["approved", "rejected", "pending"];

// A literal `.`, `(`, etc. in a search term must not be treated as regex syntax.
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A takedown hides the media attached to what was taken down, and a restore brings it back.
 * Media is created `approved`, so this only ever runs to undo or redo a takedown.
 */
const setMediaState = async (mediaIds, moderationState) => {
  const ids = mediaIds.filter(Boolean);
  if (ids.length === 0) return;
  await Media.updateMany({ _id: { $in: ids } }, { moderationState });
};

export const serializeCreator = (profile, user) => ({
  userId: profile.userId.toString(),
  name: user?.name ?? null,
  phone: user?.phone ?? null,
  displayName: profile.displayName ?? null,
  bio: profile.bio ?? null,
  gender: profile.gender ?? null,
  languages: profile.languages ?? [],
  categories: profile.categories ?? [],
  pricing: {
    audioPerMinute: profile.pricing.audioPerMinute,
    videoPerMinute: profile.pricing.videoPerMinute,
    chatPerMinute: profile.pricing.chatPerMinute,
    subscriptionWeekly: profile.pricing.subscriptionWeekly,
  },
  // `live` is the field a console should render: it is the same condition accessService
  // applies, so it answers "can anyone actually reach this creator right now".
  live: profile.verification.state === "approved",
  verification: {
    state: profile.verification.state,
    voiceSampleId: profile.verification.voiceSampleId
      ? profile.verification.voiceSampleId.toString()
      : null,
    rejectionReason: profile.verification.rejectionReason ?? null,
    reviewedAt: profile.verification.reviewedAt ?? null,
  },
  profilePhotoId: profile.profilePhotoId ? profile.profilePhotoId.toString() : null,
  stats: {
    subscriberCount: profile.stats.subscriberCount,
    contentCount: profile.stats.contentCount,
  },
  updatedAt: profile.updatedAt ?? null,
});

// `earnings` and `wallet` need a WalletTransaction/Wallet lookup that ServiceProviderProfile
// doesn't have a field for, so those two sorts are handled as a separate bounded leaderboard
// in adminInsightsService rather than here. `subscribers` sorts on the denormalised counter
// this collection already carries, so it rides the same keyset pagination as everything else.
const CREATOR_SORT_FIELDS = { recent: "updatedAt", subscribers: "stats.subscriberCount" };

// The only four numbers a creator prices themselves on — see serializeCreator's `pricing`
// block. Exposed so a range filter can validate against exactly this set, not an arbitrary
// path string a caller could otherwise use to query any field on the document.
const PRICE_FIELDS = ["audioPerMinute", "videoPerMinute", "chatPerMinute", "subscriptionWeekly"];

const parsePriceBound = (raw, name) => {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new AppError(400, `${name} must be a non-negative integer`);
  }
  return n;
};

/** Shared with adminInsightsService's earnings/wallet leaderboard, so `state`/`q`/`category`/
 * `language`/`priceField`+`minPrice`/`maxPrice` mean exactly the same thing whichever sort a
 * request asks for. Pricing lives directly on the profile (unlike earnings, which has to be
 * summed from the wallet ledger), so a range filter here is a plain, indexable Mongo range —
 * no leaderboard-style computation needed. */
export const buildCreatorFilter = async ({
  state,
  q,
  category,
  language,
  priceField,
  minPrice,
  maxPrice,
} = {}) => {
  if (state !== undefined && !CREATOR_STATES.includes(state)) {
    throw new AppError(400, `state must be one of: ${CREATOR_STATES.join(", ")}`);
  }
  const filter = state ? { "verification.state": state } : {};
  if (q) {
    // A creator is found by the name on their profile OR the name/phone on their account —
    // many creators (every bypass-created one, to start) never set a display name, and an
    // admin looking someone up usually has their phone number.
    const pattern = { $regex: escapeRegex(q), $options: "i" };
    const accounts = await User.find({
      role: "service_provider",
      $or: [{ name: pattern }, { phone: pattern }],
    })
      .select("_id")
      .lean();
    // Inside $and, because paginate() adds its own top-level $or for the cursor and would
    // otherwise silently replace this one from page two on.
    filter.$and = [
      { $or: [{ displayName: pattern }, { userId: { $in: accounts.map((a) => a._id) } }] },
    ];
  }
  if (category) filter.categories = category;
  if (language) filter.languages = language;

  const min = parsePriceBound(minPrice, "minPrice");
  const max = parsePriceBound(maxPrice, "maxPrice");
  if (min !== undefined || max !== undefined) {
    if (!priceField || !PRICE_FIELDS.includes(priceField)) {
      throw new AppError(400, `priceField must be one of: ${PRICE_FIELDS.join(", ")}`);
    }
    if (min !== undefined && max !== undefined && min > max) {
      throw new AppError(400, "minPrice cannot be greater than maxPrice");
    }
    const range = {};
    if (min !== undefined) range.$gte = min;
    if (max !== undefined) range.$lte = max;
    filter[`pricing.${priceField}`] = range;
  }

  return filter;
};

/** Every creator, newest activity first by default. `state` narrows it — e.g. `rejected` for
 * takedowns. `q` matches the profile's `displayName` or the account's name or phone.
 * `category`/`language` are exact-match against the already-indexed array fields. */
export const listCreators = async ({
  cursor,
  limit,
  state,
  q,
  category,
  language,
  priceField,
  minPrice,
  maxPrice,
  sort = "recent",
} = {}) => {
  if (!CREATOR_SORT_FIELDS[sort]) {
    throw new AppError(400, `sort must be one of: ${Object.keys(CREATOR_SORT_FIELDS).join(", ")}`);
  }
  const filter = await buildCreatorFilter({ state, q, category, language, priceField, minPrice, maxPrice });

  const page = await paginate(ServiceProviderProfile, filter, {
    cursor,
    limit: parseLimit(limit),
    sortField: CREATOR_SORT_FIELDS[sort],
  });

  const users = await User.find({ _id: { $in: page.rows.map((p) => p.userId) } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    creators: page.rows.map((profile) =>
      serializeCreator(profile, userById.get(profile.userId.toString()))
    ),
    nextCursor: page.nextCursor,
  };
};

const setCreatorState = async (adminId, creatorId, state, rejectionReason) => {
  requireObjectId(creatorId, "creator id");

  const profile = await ServiceProviderProfile.findOne({ userId: creatorId });
  if (!profile) throw new AppError(404, "creator not found");

  const update = {
    "verification.state": state,
    "verification.reviewedBy": adminId,
    "verification.reviewedAt": new Date(),
  };
  if (state === "rejected") update["verification.rejectionReason"] = rejectionReason;
  else update.$unset = { "verification.rejectionReason": "" };

  const updated = await ServiceProviderProfile.findOneAndUpdate({ userId: creatorId }, update, {
    returnDocument: "after",
  });

  await setMediaState(
    [profile.profilePhotoId, profile.coverPhotoId, profile.verification.voiceSampleId],
    state === "approved" ? "approved" : "rejected"
  );

  return serializeCreator(updated, await User.findById(creatorId));
};

/**
 * Suspend a creator. They vanish from discovery and every call and chat path immediately,
 * because accessService reads the same state. Their subscriptions and wallet are untouched —
 * this is a visibility action, not a refund.
 */
export const suspendCreator = (adminId, creatorId, { reason } = {}) => {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    // The creator sees this. A suspension with no reason gives them nothing to fix.
    throw new AppError(400, "a suspension needs a reason the creator can act on");
  }
  return setCreatorState(adminId, creatorId, "rejected", reason.trim());
};

/** Put a suspended creator back. Also un-hides the media the suspension hid. */
export const restoreCreator = (adminId, creatorId) =>
  setCreatorState(adminId, creatorId, "approved");

/**
 * Run one action per id via Promise.allSettled — a bad id in a batch must not fail the whole
 * batch, and the caller needs to see exactly which ids succeeded.
 */
const runBulk = async (ids, action) => {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new AppError(400, "ids must be a non-empty array");
  }
  const results = await Promise.allSettled(ids.map((id) => action(id)));
  const succeeded = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") succeeded.push(ids[i]);
    else failed.push({ id: ids[i], error: r.reason?.message ?? "failed" });
  });
  return { succeeded, failed };
};

// A missing reason is a caller error, not a per-item outcome — validated once, up front, so
// bulk-suspend and bulk-takedown 400 identically instead of one escaping runBulk's per-item
// Promise.allSettled by accident of suspendCreator being sync while takedownContent is async
// (whose validation throw would otherwise land in `failed` with a 200, not a 400).
const requireBulkReason = (reason) => {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    throw new AppError(400, "a reason is required");
  }
};

export const bulkSuspendCreators = (adminId, ids, { reason } = {}) => {
  requireBulkReason(reason);
  return runBulk(ids, (id) => suspendCreator(adminId, id, { reason }));
};

export const bulkRestoreCreators = (adminId, ids) =>
  runBulk(ids, (id) => restoreCreator(adminId, id));

const recountCreatorContent = async (creatorId) => {
  const contentCount = await Content.countDocuments({
    creatorId,
    deletedAt: null,
    moderationState: "approved",
  });
  await ServiceProviderProfile.updateOne(
    { userId: creatorId },
    { "stats.contentCount": contentCount }
  );
};

const serializeContent = (content) => ({
  id: content._id.toString(),
  creatorId: content.creatorId.toString(),
  caption: content.caption ?? null,
  visibility: content.visibility,
  priceCredits: content.priceCredits ?? null,
  mediaIds: content.mediaIds.map((m) => m.toString()),
  previewMediaId: content.previewMediaId ? content.previewMediaId.toString() : null,
  moderationState: content.moderationState,
  live: content.moderationState === "approved" && Boolean(content.publishedAt),
  publishedAt: content.publishedAt ?? null,
  createdAt: content.createdAt,
});

const CONTENT_VISIBILITIES = ["public", "subscribers", "paid"];

/** Every post, newest first. `state` narrows by moderation state; `q` matches caption;
 * `visibility` matches the post's visibility tier exactly. */
export const listContent = async ({ cursor, limit, state, q, visibility, creatorId } = {}) => {
  if (state !== undefined && !CONTENT_STATES.includes(state)) {
    throw new AppError(400, `state must be one of: ${CONTENT_STATES.join(", ")}`);
  }
  if (visibility !== undefined && !CONTENT_VISIBILITIES.includes(visibility)) {
    throw new AppError(400, `visibility must be one of: ${CONTENT_VISIBILITIES.join(", ")}`);
  }
  if (creatorId !== undefined) requireObjectId(creatorId, "creatorId");

  const filter = { deletedAt: null };
  if (state) filter.moderationState = state;
  if (q) filter.caption = { $regex: escapeRegex(q), $options: "i" };
  if (visibility) filter.visibility = visibility;
  if (creatorId) filter.creatorId = creatorId;

  const page = await paginate(Content, filter, { cursor, limit: parseLimit(limit) });
  return { content: page.rows.map(serializeContent), nextCursor: page.nextCursor };
};

const setContentState = async (contentId, state) => {
  requireObjectId(contentId, "content id");

  const content = await Content.findById(contentId);
  if (!content || content.deletedAt) throw new AppError(404, "content not found");

  content.moderationState = state;
  // publishedAt is what makes a post visible. A takedown clears it; a restore issues a new
  // timestamp, which puts the post back at the top of the feed rather than back in history.
  content.publishedAt = state === "approved" ? new Date() : null;
  await content.save();

  await setMediaState(
    [...content.mediaIds, content.previewMediaId],
    state === "approved" ? "approved" : "rejected"
  );
  await recountCreatorContent(content.creatorId);

  return serializeContent(content);
};

/** Take a post down. It disappears from every feed and 404s, and its media stops resolving. */
export const takedownContent = async (contentId, { reason } = {}) => {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    throw new AppError(400, "a takedown needs a reason");
  }
  return setContentState(contentId, "rejected");
};

/** Put a post back. */
export const restoreContent = (contentId) => setContentState(contentId, "approved");

export const bulkTakedownContent = (ids, { reason } = {}) => {
  requireBulkReason(reason);
  return runBulk(ids, (id) => takedownContent(id, { reason }));
};

export const bulkRestoreContent = (ids) => runBulk(ids, (id) => restoreContent(id));

const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 };
const EARNING_TYPE_KEYS = {
  call_credit: "calls",
  chat_credit: "chat",
  content_credit: "content",
  subscription_credit: "subscriptions",
};

const dayKey = (d) => d.toISOString().slice(0, 10);

const buildDateRange = (days) => {
  const dates = [];
  for (let i = days - 1; i >= 0; i -= 1) dates.push(dayKey(new Date(Date.now() - i * 86_400_000)));
  return dates;
};

/** Daily earnings-by-stream and activity (calls/chat/signups) over the requested range, one
 * row per day, zero-filled — a dashboard trend chart needs every day present, not sparse
 * points. */
export const getAnalytics = async ({ range } = {}) => {
  if (range !== undefined && !RANGE_DAYS[range]) {
    throw new AppError(400, `range must be one of: ${Object.keys(RANGE_DAYS).join(", ")}`);
  }
  const resolvedRange = range ?? "30d";
  const days = RANGE_DAYS[resolvedRange];
  const since = new Date(Date.now() - days * 86_400_000);
  const dateExpr = { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } };

  const [earningsRows, callRows, chatRows, signupRows] = await Promise.all([
    WalletTransaction.aggregate([
      { $match: { createdAt: { $gte: since }, type: { $in: Object.keys(EARNING_TYPE_KEYS) } } },
      { $group: { _id: { date: dateExpr, type: "$type" }, total: { $sum: "$amount" } } },
    ]),
    Call.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
    ChatSession.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
    User.aggregate([
      { $match: { createdAt: { $gte: since }, role: { $ne: "admin" } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
  ]);

  const earningsByDate = new Map();
  for (const row of earningsRows) {
    const bucket = earningsByDate.get(row._id.date) ?? { calls: 0, chat: 0, content: 0, subscriptions: 0 };
    bucket[EARNING_TYPE_KEYS[row._id.type]] = row.total;
    earningsByDate.set(row._id.date, bucket);
  }
  const callsByDate = new Map(callRows.map((r) => [r._id, r.count]));
  const chatsByDate = new Map(chatRows.map((r) => [r._id, r.count]));
  const signupsByDate = new Map(signupRows.map((r) => [r._id, r.count]));

  const dates = buildDateRange(days);
  return {
    range: resolvedRange,
    earnings: dates.map((date) => ({
      date,
      ...(earningsByDate.get(date) ?? { calls: 0, chat: 0, content: 0, subscriptions: 0 }),
    })),
    activity: dates.map((date) => ({
      date,
      calls: callsByDate.get(date) ?? 0,
      chatSessions: chatsByDate.get(date) ?? 0,
      signups: signupsByDate.get(date) ?? 0,
    })),
  };
};

/** Platform totals for the admin dashboard. */
export const getPlatformStats = async () => {
  const now = new Date();

  const [
    users,
    creators,
    liveCreators,
    suspendedCreators,
    contentTotal,
    takenDownContent,
    activeSubscriptions,
    calls,
    chatSessions,
    balances,
    earnings,
  ] = await Promise.all([
    User.countDocuments({ role: "user" }),
    User.countDocuments({ role: "service_provider" }),
    ServiceProviderProfile.countDocuments({ "verification.state": "approved" }),
    ServiceProviderProfile.countDocuments({ "verification.state": "rejected" }),
    Content.countDocuments({ deletedAt: null }),
    Content.countDocuments({ moderationState: "rejected", deletedAt: null }),
    Subscription.countDocuments({
      status: { $in: ["active", "cancelled"] },
      expiresAt: { $gt: now },
    }),
    Call.countDocuments(),
    ChatSession.countDocuments(),
    Wallet.aggregate([{ $group: { _id: null, total: { $sum: "$balance" } } }]),
    WalletTransaction.aggregate([
      {
        $match: {
          type: { $in: ["call_credit", "chat_credit", "content_credit", "subscription_credit"] },
        },
      },
      { $group: { _id: "$type", total: { $sum: "$amount" } } },
    ]),
  ]);

  const earnedByType = new Map(earnings.map((row) => [row._id, row.total]));

  return {
    users,
    creators,
    liveCreators,
    suspendedCreators,
    content: { total: contentTotal, takenDown: takenDownContent },
    activeSubscriptions,
    calls,
    chatSessions,
    creditsInCirculation: balances[0]?.total ?? 0,
    // Gross credits paid to creators, by stream. This is spend, not revenue — there is no
    // real money in the system yet.
    creatorEarnings: {
      calls: earnedByType.get("call_credit") ?? 0,
      chat: earnedByType.get("chat_credit") ?? 0,
      content: earnedByType.get("content_credit") ?? 0,
      subscriptions: earnedByType.get("subscription_credit") ?? 0,
    },
  };
};
