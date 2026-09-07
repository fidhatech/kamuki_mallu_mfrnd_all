import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { isOnline } from "../realtime/presence.js";
import { findCallByUser } from "../realtime/callRegistry.js";
import { findSessionsForUser } from "../realtime/chatRegistry.js";
import { listCreators as listCreatorsBase } from "./moderationService.js";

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
export const listCreatorsEnriched = async ({ cursor, limit, state } = {}) => {
  const page = await listCreatorsBase({ cursor, limit, state });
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
