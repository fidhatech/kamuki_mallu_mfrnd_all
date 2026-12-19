import mongoose from "mongoose";
import Content from "../models/Content.js";
import ContentUnlock from "../models/ContentUnlock.js";
import Subscription from "../models/Subscription.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { applyTransaction } from "./walletService.js";
import { commissionFor, splitCharge } from "./platformPricingService.js";
import { canAccess, assertAccess, findActiveSubscription } from "./accessService.js";
import { getViewUrl, requireUsableMedia } from "./storageService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";
import { notifyNewContent } from "./pushService.js";

const VISIBILITIES = ["public", "subscribers", "paid"];
const UNLOCK_MODES = ["permanent", "timed"];

const maxMediaPerPost = () => Number(process.env.CONTENT_MAX_MEDIA_PER_POST) || 10;

/**
 * Whether a viewer may see a post's media, and if not, why. The rules differ per item, which
 * is why this sits alongside accessService rather than inside it: `public` is always
 * viewable, `subscribers` needs an active subscription, `paid` needs an unexpired unlock.
 */
export const canView = async ({ userId, content }) => {
  if (String(content.creatorId) === String(userId)) {
    return { entitled: true, reason: null };
  }

  if (content.visibility === "public") return { entitled: true, reason: null };

  if (content.visibility === "subscribers") {
    const subscription = await findActiveSubscription(userId, content.creatorId);
    return subscription
      ? { entitled: true, reason: null }
      : { entitled: false, reason: "subscription_required" };
  }

  // paid
  const unlock = await ContentUnlock.findOne({
    userId,
    contentId: content._id,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
  });
  return unlock ? { entitled: true, reason: null } : { entitled: false, reason: "unlock_required" };
};

const resolveMediaUrls = async (mediaIds, viewerId) => {
  const urls = await Promise.all(
    mediaIds.map(async (mediaId) => {
      try {
        // The viewer's entitlement to the POST has already been decided; this bypasses
        // storageService's own per-kind check for exactly that reason.
        return await getViewUrl(mediaId, { viewerId, extraCheck: () => true });
      } catch {
        // A single missing or expired object must not take the whole post down.
        return null;
      }
    })
  );
  return urls.filter(Boolean);
};

export const serializeContent = async (content, { viewerId, entitlement }) => {
  const verdict = entitlement ?? (await canView({ userId: viewerId, content }));

  // The single most important rule in this file: a non-entitled viewer never receives a
  // media URL, not even a broken one. They get the preview, if the creator supplied one.
  const media = verdict.entitled ? await resolveMediaUrls(content.mediaIds, viewerId) : [];
  const preview =
    !verdict.entitled && content.previewMediaId
      ? await resolveMediaUrls([content.previewMediaId], viewerId)
      : [];

  return {
    id: content._id.toString(),
    creatorId: content.creatorId.toString(),
    caption: content.caption ?? null,
    visibility: content.visibility,
    priceCredits: content.priceCredits ?? null,
    unlockMode: content.unlockMode ?? null,
    unlockDurationHours: content.unlockDurationHours ?? null,
    moderationState: content.moderationState,
    publishedAt: content.publishedAt ?? null,
    createdAt: content.createdAt,
    mediaCount: content.mediaIds.length,
    entitled: verdict.entitled,
    reason: verdict.reason,
    media,
    preview: preview[0] ?? null,
    stats: {
      viewCount: content.stats.viewCount,
      unlockCount: content.stats.unlockCount,
      earnedCredits: content.stats.earnedCredits,
    },
  };
};

const recountContent = async (creatorId, session = null) => {
  const contentCount = await Content.countDocuments({
    creatorId,
    deletedAt: null,
    moderationState: "approved",
  }).session(session);

  await ServiceProviderProfile.updateOne(
    { userId: creatorId },
    { "stats.contentCount": contentCount },
    session ? { session } : {}
  );
};

const validatePricing = ({ visibility, priceCredits, unlockMode, unlockDurationHours }) => {
  if (visibility !== "paid") return;

  if (!Number.isInteger(priceCredits) || priceCredits <= 0) {
    throw new AppError(400, "paid content needs a priceCredits above 0, in whole credits");
  }
  if (unlockMode === "timed") {
    if (!Number.isInteger(unlockDurationHours) || unlockDurationHours < 1) {
      throw new AppError(400, "a timed unlock needs unlockDurationHours, a whole number of hours");
    }
  } else if (unlockDurationHours !== undefined && unlockDurationHours !== null) {
    throw new AppError(400, "unlockDurationHours only applies when unlockMode is timed");
  }
};

export const createContent = async (creatorId, body) => {
  const { caption, mediaIds, previewMediaId, visibility = "public", priceCredits } = body;
  const unlockMode = body.unlockMode ?? "permanent";
  const { unlockDurationHours } = body;

  if (!VISIBILITIES.includes(visibility)) {
    throw new AppError(400, `visibility must be one of: ${VISIBILITIES.join(", ")}`);
  }
  if (!UNLOCK_MODES.includes(unlockMode)) {
    throw new AppError(400, `unlockMode must be one of: ${UNLOCK_MODES.join(", ")}`);
  }
  if (caption !== undefined && (typeof caption !== "string" || caption.length > 2000)) {
    throw new AppError(400, "caption must be a string of at most 2000 characters");
  }
  if (!Array.isArray(mediaIds) || mediaIds.length < 1 || mediaIds.length > maxMediaPerPost()) {
    throw new AppError(400, `a post needs between 1 and ${maxMediaPerPost()} media items`);
  }

  validatePricing({ visibility, priceCredits, unlockMode, unlockDurationHours });

  // Every referenced media must exist, belong to this creator, and be a confirmed upload —
  // checked before anything is written, so a bad reference creates no half-made post.
  for (const mediaId of mediaIds) {
    requireObjectId(mediaId, "media id");
    await requireUsableMedia(mediaId, creatorId, "content");
  }
  if (previewMediaId) {
    requireObjectId(previewMediaId, "preview media id");
    await requireUsableMedia(previewMediaId, creatorId, "content");
  }

  const content = await Content.create({
    creatorId,
    caption,
    mediaIds,
    previewMediaId,
    visibility,
    priceCredits: visibility === "paid" ? priceCredits : undefined,
    unlockMode: visibility === "paid" ? unlockMode : "permanent",
    unlockDurationHours: unlockMode === "timed" ? unlockDurationHours : undefined,
  });

  await recountContent(creatorId);

  // Fan-out to every subscriber runs in the background; the creator's publish returns now.
  notifyNewContent({ creatorId, contentId: content._id });

  // Live immediately — moderation is reactive, so there is no pending state to wait through.
  return serializeContent(content, { viewerId: creatorId, entitlement: { entitled: true, reason: null } });
};

/** The post as the viewer is allowed to see it, or a 404/403 if they may not see it at all. */
export const getContentForViewer = async (contentId, { viewerId, viewerRole }) => {
  requireObjectId(contentId, "content id");
  const content = await Content.findById(contentId);
  if (!content || content.deletedAt) throw new AppError(404, "content not found");

  const isOwner = content.creatorId.toString() === String(viewerId);

  if (!isOwner && viewerRole !== "admin") {
    // A post is live from creation; this only bites once an admin has taken it down, and
    // then it must be indistinguishable from a post that never existed.
    if (content.moderationState !== "approved" || !content.publishedAt) {
      throw new AppError(404, "content not found");
    }
    // Reachability — approval and blocking — before any per-item rule.
    await assertAccess({ userId: viewerId, creatorId: content.creatorId, feature: "content" });

    await Content.updateOne({ _id: content._id }, { $inc: { "stats.viewCount": 1 } });
  }

  return serializeContent(content, { viewerId });
};

const findOwnContent = async (creatorId, contentId) => {
  requireObjectId(contentId, "content id");
  const content = await Content.findById(contentId);
  // 404 rather than 403 for another creator's post: its existence is not their business.
  if (!content || content.deletedAt || content.creatorId.toString() !== String(creatorId)) {
    throw new AppError(404, "content not found");
  }
  return content;
};

export const updateContent = async (creatorId, contentId, body) => {
  const content = await findOwnContent(creatorId, contentId);

  const visibility = body.visibility ?? content.visibility;
  if (!VISIBILITIES.includes(visibility)) {
    throw new AppError(400, `visibility must be one of: ${VISIBILITIES.join(", ")}`);
  }

  const unlockMode = body.unlockMode ?? content.unlockMode;
  const priceCredits = body.priceCredits ?? content.priceCredits;
  const unlockDurationHours =
    body.unlockDurationHours ?? (unlockMode === "timed" ? content.unlockDurationHours : undefined);

  validatePricing({ visibility, priceCredits, unlockMode, unlockDurationHours });

  if (body.caption !== undefined) {
    if (typeof body.caption !== "string" || body.caption.length > 2000) {
      throw new AppError(400, "caption must be a string of at most 2000 characters");
    }
    content.caption = body.caption;
  }

  content.visibility = visibility;
  content.unlockMode = visibility === "paid" ? unlockMode : "permanent";
  content.priceCredits = visibility === "paid" ? priceCredits : undefined;
  content.unlockDurationHours = unlockMode === "timed" ? unlockDurationHours : undefined;

  await content.save();

  return serializeContent(content, {
    viewerId: creatorId,
    entitlement: { entitled: true, reason: null },
  });
};

export const deleteContent = async (creatorId, contentId) => {
  const content = await findOwnContent(creatorId, contentId);
  content.deletedAt = new Date();
  await content.save();
  await recountContent(creatorId);
};

export const unlockContent = async (userId, contentId) => {
  requireObjectId(contentId, "content id");
  const content = await Content.findById(contentId);
  if (
    !content ||
    content.deletedAt ||
    content.moderationState !== "approved" ||
    !content.publishedAt
  ) {
    throw new AppError(404, "content not found");
  }

  await assertAccess({ userId, creatorId: content.creatorId, feature: "content" });

  if (content.visibility !== "paid") {
    throw new AppError(409, "this content is not sold individually");
  }

  const existing = await ContentUnlock.findOne({ userId, contentId: content._id });
  const stillValid =
    existing && (!existing.expiresAt || existing.expiresAt.getTime() > Date.now());
  if (stillValid) {
    // Idempotent: paying twice for something already owned is always a bug, never intent.
    return {
      alreadyUnlocked: true,
      content: await serializeContent(content, {
        viewerId: userId,
        entitlement: { entitled: true, reason: null },
      }),
    };
  }

  const expiresAt =
    content.unlockMode === "timed"
      ? new Date(Date.now() + content.unlockDurationHours * 3_600_000)
      : null;

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      // The buyer pays the post's price; the creator is credited net of the platform's cut.
      const { creator } = splitCharge(
        content.priceCredits,
        await commissionFor(content.creatorId, "content", session)
      );

      // A lapsed timed unlock is re-bought by UPDATING the row — the compound unique index
      // means a second receipt would be rejected anyway, and one row per pair keeps the
      // entitlement query a point lookup.
      await ContentUnlock.updateOne(
        { userId, contentId: content._id },
        {
          userId,
          contentId: content._id,
          creatorId: content.creatorId,
          pricePaid: content.priceCredits,
          creatorCredits: creator,
          unlockedAt: new Date(),
          expiresAt,
        },
        { upsert: true, session }
      );

      await applyTransaction(
        userId,
        "content_debit",
        -content.priceCredits,
        content._id.toString(),
        session
      );
      if (creator > 0) {
        await applyTransaction(content.creatorId, "content_credit", creator, content._id.toString(), session);
      }

      await Content.updateOne(
        { _id: content._id },
        { $inc: { "stats.unlockCount": 1, "stats.earnedCredits": creator } },
        { session }
      );
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) {
      throw new AppError(402, "insufficient balance");
    }
    throw err;
  } finally {
    await session.endSession();
  }

  return {
    alreadyUnlocked: false,
    content: await serializeContent(await Content.findById(content._id), {
      viewerId: userId,
      entitlement: { entitled: true, reason: null },
    }),
  };
};

/** The user's home feed: published posts from the creators they subscribe to. */
export const getFeed = async (userId, { cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);

  const subscriptions = await Subscription.find({
    userId,
    status: { $in: ["active", "cancelled"] },
    expiresAt: { $gt: new Date() },
  }).select("creatorId");

  const creatorIds = subscriptions.map((s) => s.creatorId);
  if (creatorIds.length === 0) return { content: [], nextCursor: null };

  const page = await paginate(
    Content,
    {
      creatorId: { $in: creatorIds },
      deletedAt: null,
      moderationState: "approved",
      publishedAt: { $ne: null },
    },
    { cursor, limit: pageSize, sortField: "publishedAt" }
  );

  const content = await Promise.all(
    page.rows.map((row) => serializeContent(row, { viewerId: userId }))
  );

  return { content, nextCursor: page.nextCursor };
};

/** One creator's published content, each item carrying the caller's entitlement. */
export const listCreatorContent = async (creatorId, { viewerId, cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);
  const isOwner = String(creatorId) === String(viewerId);

  if (!isOwner) {
    const verdict = await canAccess({ userId: viewerId, creatorId, feature: "content" });
    if (!verdict.allowed) {
      throw new AppError(verdict.reason === "blocked" ? 403 : 404, verdict.reason);
    }
  }

  const filter = { creatorId, deletedAt: null };
  if (!isOwner) {
    filter.moderationState = "approved";
    filter.publishedAt = { $ne: null };
  }

  const page = await paginate(Content, filter, {
    cursor,
    limit: pageSize,
    sortField: isOwner ? "createdAt" : "publishedAt",
  });

  const content = await Promise.all(
    page.rows.map((row) => serializeContent(row, { viewerId }))
  );

  return { content, nextCursor: page.nextCursor };
};
