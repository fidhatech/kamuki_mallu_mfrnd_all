import Call from "../models/Call.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import { creatorShare } from "./platformPricingService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

// A call has exactly two participants; which side you were on decides the label and the
// money: the caller sees the rate and what they spent, the creator only what they earned —
// never the price the caller paid.
const roleOf = (call, accountId) =>
  call.callerId.toString() === String(accountId) ? "caller" : "provider";

const serializeCall = (call, accountId, peer, peerProfile) => ({
  id: call._id.toString(),
  role: roleOf(call, accountId),
  // Whoever was on the other end, from the caller's point of view — a history screen needs
  // a name and a face, not a role. Same peer shape chatService's thread list uses.
  peer: peer
    ? {
        id: peer._id.toString(),
        name: peer.name,
        displayName: peerProfile?.displayName ?? peer.name,
        // Same fallback chatService's thread serializer uses: the creator's own curated
        // photo first, the account-level one (the only kind a plain user has) otherwise.
        profilePhotoId: peerProfile?.profilePhotoId
          ? peerProfile.profilePhotoId.toString()
          : peer.profilePhotoId
            ? peer.profilePhotoId.toString()
            : null,
      }
    : null,
  callType: call.callType,
  status: call.status,
  ...(roleOf(call, accountId) === "provider"
    ? {
        earnPerBlock: creatorShare(call.ratePerMinuteSnapshot, call.commissionPctSnapshot ?? 0),
        creditsEarned:
          call.minutesBilled * creatorShare(call.ratePerMinuteSnapshot, call.commissionPctSnapshot ?? 0),
      }
    : {
        ratePerMinute: call.ratePerMinuteSnapshot,
        // Derived, not stored: sessionBillingService bills exactly ratePerMinuteSnapshot
        // credits per block, so this is always minutesBilled * ratePerMinuteSnapshot.
        creditsSpent: call.minutesBilled * call.ratePerMinuteSnapshot,
      }),
  minutesBilled: call.minutesBilled,
  // `ratePerMinute` buys `blockSeconds` (a minute unless an admin set another block), and
  // `minutesBilled` counts blocks.
  blockSeconds: call.billingBlockSecondsSnapshot ?? 60,
  endReason: call.endReason ?? null,
  startedAt: call.startedAt ?? null,
  endedAt: call.endedAt ?? null,
  createdAt: call.createdAt,
});

/**
 * The caller's call history, either side: a user sees calls they placed, a creator sees
 * calls they received. Newest first, cursor-paginated on the same {callerId|providerId,
 * createdAt} indexes the Call model already carries for this exact query shape.
 */
export const listCalls = async (accountId, { cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);

  const page = await paginate(
    Call,
    { $or: [{ callerId: accountId }, { providerId: accountId }] },
    { cursor, limit: pageSize, sortField: "createdAt" }
  );

  const peerIds = page.rows.map((c) =>
    c.callerId.toString() === String(accountId) ? c.providerId : c.callerId
  );
  const [peers, profiles] = await Promise.all([
    User.find({ _id: { $in: peerIds } }),
    ServiceProviderProfile.find({ userId: { $in: peerIds } }),
  ]);
  const peerById = new Map(peers.map((u) => [u._id.toString(), u]));
  const profileByUserId = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    calls: page.rows.map((call) => {
      const peerId = (call.callerId.toString() === String(accountId)
        ? call.providerId
        : call.callerId
      ).toString();
      return serializeCall(call, accountId, peerById.get(peerId), profileByUserId.get(peerId));
    }),
    nextCursor: page.nextCursor,
  };
};

/** One call's detail — what it cost and how it ended. Visible to both participants. */
export const getCall = async (accountId, callId) => {
  requireObjectId(callId, "call id");
  const call = await Call.findById(callId);
  if (
    !call ||
    (call.callerId.toString() !== String(accountId) &&
      call.providerId.toString() !== String(accountId))
  ) {
    throw new AppError(404, "call not found");
  }

  const peerId = call.callerId.toString() === String(accountId) ? call.providerId : call.callerId;
  const [peer, profile] = await Promise.all([
    User.findById(peerId),
    ServiceProviderProfile.findOne({ userId: peerId }),
  ]);

  return serializeCall(call, accountId, peer, profile);
};
