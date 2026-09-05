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
 * Approving a profile or a post also clears the media attached to it.
 *
 * Without this, moderation deadlocks: media is uploaded as `pending`, storageService only
 * serves an approved photo to a stranger, and nothing else would ever move it — so every
 * creator's profile photo would stay invisible forever.
 */
const setMediaState = async (mediaIds, moderationState) => {
  const ids = mediaIds.filter(Boolean);
  if (ids.length === 0) return;
  await Media.updateMany({ _id: { $in: ids } }, { moderationState });
};

const serializePendingCreator = (profile, user) => ({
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
  verification: {
    state: profile.verification.state,
    voiceSampleId: profile.verification.voiceSampleId
      ? profile.verification.voiceSampleId.toString()
      : null,
    rejectionReason: profile.verification.rejectionReason ?? null,
    reviewedAt: profile.verification.reviewedAt ?? null,
  },
  profilePhotoId: profile.profilePhotoId ? profile.profilePhotoId.toString() : null,
  updatedAt: profile.updatedAt ?? null,
});

export const listPendingCreators = async ({ cursor, limit } = {}) => {
  const page = await paginate(
    ServiceProviderProfile,
    { "verification.state": "pending" },
    { cursor, limit: parseLimit(limit), sortField: "updatedAt" }
  );

  const users = await User.find({ _id: { $in: page.rows.map((p) => p.userId) } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    creators: page.rows.map((profile) =>
      serializePendingCreator(profile, userById.get(profile.userId.toString()))
    ),
    nextCursor: page.nextCursor,
  };
};

const reviewCreator = async (adminId, creatorId, state, rejectionReason) => {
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

  // The reviewer looked at the photos and the voice sample; the decision covers them.
  await setMediaState(
    [profile.profilePhotoId, profile.coverPhotoId, profile.verification.voiceSampleId],
    state === "approved" ? "approved" : "rejected"
  );

  return serializePendingCreator(updated, await User.findById(creatorId));
};

export const approveCreator = (adminId, creatorId) =>
  reviewCreator(adminId, creatorId, "approved");

export const rejectCreator = (adminId, creatorId, { reason } = {}) => {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    // A rejection with no reason gives the creator nothing to fix and guarantees a
    // resubmission of the same thing.
    throw new AppError(400, "a rejection needs a reason the creator can act on");
  }
  return reviewCreator(adminId, creatorId, "rejected", reason.trim());
};

const recountCreatorContent = async (creatorId) => {
  const contentCount = await Content.countDocuments({
    creatorId,
    deletedAt: null,
    moderationState: "approved",
  });
  await ServiceProviderProfile.updateOne({ userId: creatorId }, { "stats.contentCount": contentCount });
};

const serializeModeratedContent = (content) => ({
  id: content._id.toString(),
  creatorId: content.creatorId.toString(),
  caption: content.caption ?? null,
  visibility: content.visibility,
  priceCredits: content.priceCredits ?? null,
  mediaIds: content.mediaIds.map((m) => m.toString()),
  previewMediaId: content.previewMediaId ? content.previewMediaId.toString() : null,
  moderationState: content.moderationState,
  publishedAt: content.publishedAt ?? null,
  createdAt: content.createdAt,
});

export const listPendingContent = async ({ cursor, limit } = {}) => {
  const page = await paginate(
    Content,
    { moderationState: "pending", deletedAt: null },
    { cursor, limit: parseLimit(limit) }
  );
  return { content: page.rows.map(serializeModeratedContent), nextCursor: page.nextCursor };
};

const reviewContent = async (contentId, state) => {
  requireObjectId(contentId, "content id");

  const content = await Content.findById(contentId);
  if (!content || content.deletedAt) throw new AppError(404, "content not found");

  content.moderationState = state;
  // publishedAt is what makes a post visible, and it is set once — re-approving a post that
  // was already live must not reorder it in everyone's feed.
  if (state === "approved" && !content.publishedAt) content.publishedAt = new Date();
  if (state === "rejected") content.publishedAt = null;
  await content.save();

  await setMediaState(
    [...content.mediaIds, content.previewMediaId],
    state === "approved" ? "approved" : "rejected"
  );
  await recountCreatorContent(content.creatorId);

  return serializeModeratedContent(content);
};

export const approveContent = (contentId) => reviewContent(contentId, "approved");
export const rejectContent = async (contentId, { reason } = {}) => {
  if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
    throw new AppError(400, "a rejection needs a reason the creator can act on");
  }
  return reviewContent(contentId, "rejected");
};

/** Platform totals for the admin dashboard. */
export const getPlatformStats = async () => {
  const now = new Date();

  const [
    users,
    creators,
    approvedCreators,
    pendingCreators,
    contentTotal,
    pendingContent,
    activeSubscriptions,
    calls,
    chatSessions,
    balances,
    earnings,
  ] = await Promise.all([
    User.countDocuments({ role: "user" }),
    User.countDocuments({ role: "service_provider" }),
    ServiceProviderProfile.countDocuments({ "verification.state": "approved" }),
    ServiceProviderProfile.countDocuments({ "verification.state": "pending" }),
    Content.countDocuments({ deletedAt: null }),
    Content.countDocuments({ moderationState: "pending", deletedAt: null }),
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
    approvedCreators,
    pendingCreators,
    content: { total: contentTotal, pending: pendingContent },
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
