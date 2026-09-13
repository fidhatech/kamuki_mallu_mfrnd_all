import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { isOnline } from "../realtime/presence.js";
import { findCallByUser } from "../realtime/callRegistry.js";
import { findSessionsForUser } from "../realtime/chatRegistry.js";
import { listCreators as listCreatorsBase } from "./moderationService.js";
import User from "../models/User.js";
import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";
import { AppError } from "../utils/AppError.js";
import { requireObjectId } from "../utils/objectId.js";
import { getOwnProfile, getEarnings } from "./providerProfileService.js";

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

/**
 * Every creator, admin view: live status, wallet balance and earnings-to-date layered onto
 * the existing moderation list. Batched, not per-row — one Wallet query and one
 * WalletTransaction aggregate for the whole page, matching how listCreators itself batches
 * the User lookup.
 */
export const listCreatorsEnriched = async ({ cursor, limit, state, q, category, language } = {}) => {
  const page = await listCreatorsBase({ cursor, limit, state, q, category, language });
  if (page.creators.length === 0) return page;

  const ids = page.creators.map((c) => c.userId);
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));

  const [wallets, earningsRows] = await Promise.all([
    Wallet.find({ userId: { $in: ids } }),
    WalletTransaction.aggregate([
      { $match: { userId: { $in: objectIds }, type: { $in: EARNING_TYPES } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ]),
  ]);

  const balanceByUser = new Map(wallets.map((w) => [w.userId.toString(), w.balance]));
  const earningsByUser = new Map(earningsRows.map((r) => [r._id.toString(), r.total]));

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

export const requireCreatorUser = async (creatorId) => {
  requireObjectId(creatorId, "creator id");
  const user = await User.findById(creatorId);
  if (!user || user.role !== "service_provider") {
    throw new AppError(404, "creator not found");
  }
  return user;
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
  const [profile, earnings, liveStatus] = await Promise.all([
    getOwnProfile(creatorId),
    getCreatorEarnings(creatorId),
    getLiveStatus(creatorId),
  ]);

  return {
    ...profile,
    phone: user.phone ?? null,
    live: profile.verification.state === "approved",
    earnings,
    liveStatus,
  };
};
