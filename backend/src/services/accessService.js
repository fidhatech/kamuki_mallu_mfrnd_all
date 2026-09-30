import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Subscription from "../models/Subscription.js";
import Block from "../models/Block.js";
import Wallet from "../models/Wallet.js";
import { DEFAULT_BLOCK_SECONDS } from "./platformPricingService.js";
import { AppError } from "../utils/AppError.js";
import { acceptsAudioCalls, acceptsVideoCalls } from "../utils/availability.js";
import { requireObjectId } from "../utils/objectId.js";

// One service answers "can this user do this thing with this creator right now", and every
// call site — REST and socket — asks it rather than re-deriving the rules. Each creator has
// their own terms per feature (admin-set prices, their own access and availability), which without this would spray conditionals through every
// handler; adding a fourth billable feature later means adding a case here, not auditing the
// codebase.

const FEATURES = ["audio", "video", "chat", "content"];

// Which pricing field and availability switch each feature reads. `content` has neither: it
// is not billed per minute and is not something a creator toggles off — an individual post's
// price and visibility are the item's own business, answered by contentAccessService.
const FEATURE_CONFIG = {
  audio: { rateField: "audioPerMinute", accepts: acceptsAudioCalls },
  video: { rateField: "videoPerMinute", accepts: acceptsVideoCalls },
  chat: { rateField: "chatPerMinute", accepts: (a) => a?.acceptingChats ?? false },
  content: { rateField: null, accepts: null },
};

// `blockSeconds` is how many seconds one `rate` buys for a timed feature (null for content),
// so a client can say "5 coins / 10 sec" rather than assuming a minute.
const deny = (reason, { requires = null, rate = null, blockSeconds = null } = {}) => ({
  allowed: false,
  reason,
  requires,
  rate,
  blockSeconds,
  subscription: null,
});

/** The subscription that actually grants access right now, or null. */
export const findActiveSubscription = async (userId, creatorId) => {
  // Status AND date, both. A row can be `active` but lapsed (no sweeper has run yet), and it
  // can be `cancelled` but still inside its paid period — cancelling buys no refund, so the
  // subscriber keeps access until expiresAt.
  return Subscription.findOne({
    userId,
    creatorId,
    status: { $in: ["active", "cancelled"] },
    expiresAt: { $gt: new Date() },
  }).sort({ expiresAt: -1 });
};

export const isBlockedEitherWay = async (a, b) => {
  const block = await Block.findOne({
    $or: [
      { blockerId: a, blockedId: b },
      { blockerId: b, blockedId: a },
    ],
  });
  return Boolean(block);
};

const serializeSubscription = (sub) =>
  sub
    ? {
        id: sub._id.toString(),
        status: sub.status,
        startedAt: sub.startedAt,
        expiresAt: sub.expiresAt,
        autoRenew: sub.autoRenew,
      }
    : null;

/**
 * Returns a structured verdict, never a bare boolean — the client needs to know WHY in order
 * to render the right call to action (subscribe / top up / unblock).
 *
 * Evaluation order matters and the first failure wins. In particular a blocked user must
 * never be told to top up, and an unapproved creator must not be distinguishable from an
 * unavailable one.
 */
export const canAccess = async ({ userId, creatorId, feature }) => {
  if (!FEATURES.includes(feature)) {
    throw new AppError(400, `feature must be one of: ${FEATURES.join(", ")}`);
  }
  requireObjectId(userId, "userId");
  requireObjectId(creatorId, "creatorId");
  if (String(userId) === String(creatorId)) {
    throw new AppError(400, "a creator cannot access their own paid features");
  }

  const config = FEATURE_CONFIG[feature];

  // 1. The creator exists, is a creator, and has been approved. Nothing is discoverable or
  //    reachable before approval — this is what stops a fresh signup taking paid calls.
  const [creator, profile] = await Promise.all([
    User.findById(creatorId),
    ServiceProviderProfile.findOne({ userId: creatorId }),
  ]);

  if (
    !creator ||
    creator.role !== "service_provider" ||
    !profile ||
    profile.verification.state !== "approved"
  ) {
    return deny("creator_unavailable");
  }

  // 2. Either party has blocked the other.
  if (await isBlockedEitherWay(userId, creatorId)) {
    return deny("blocked");
  }

  // 3. The creator is not accepting this kind of contact right now. Distinct from presence:
  //    they can be online in the app with the switch off.
  if (config.accepts && !config.accepts(profile.availability)) {
    return deny("creator_unavailable");
  }

  // An unpriced feature (no platform price and no override) is unavailable, never free —
  // free is an explicit 0 set by an admin.
  const rate = config.rateField ? (profile.pricing?.[config.rateField] ?? null) : null;
  const blockSeconds = config.rateField ? (profile.billingBlockSeconds?.[feature] ?? DEFAULT_BLOCK_SECONDS) : null;
  if (config.rateField && rate === null) {
    return deny("creator_unavailable");
  }

  const subscription = await findActiveSubscription(userId, creatorId);

  // 4. The creator gated this feature behind a subscription.
  if (feature !== "content" && profile.access[feature] === "subscribers_only" && !subscription) {
    return deny("subscription_required", { requires: "subscription", rate, blockSeconds });
  }

  // 5. The wallet cannot cover a single block at the current rate. A free feature (rate 0)
  //    passes with an empty wallet, and with no wallet row at all.
  if (rate > 0) {
    const wallet = await Wallet.findOne({ userId });
    if (!wallet || wallet.balance < rate) {
      return deny("insufficient_balance", { requires: "credits", rate, blockSeconds });
    }
  }

  return {
    allowed: true,
    reason: null,
    requires: null,
    rate,
    blockSeconds,
    subscription: serializeSubscription(subscription),
  };
};

/**
 * Throwing wrapper for REST call sites. 402 for money specifically, so a client can route
 * straight to top-up without parsing the message; 403 for everything else.
 */
export const assertAccess = async (args) => {
  const verdict = await canAccess(args);
  if (verdict.allowed) return verdict;

  const status =
    verdict.reason === "insufficient_balance"
      ? 402
      : verdict.reason === "creator_unavailable"
        ? 404
        : 403;

  const error = new AppError(status, verdict.reason);
  error.verdict = verdict;
  throw error;
};
