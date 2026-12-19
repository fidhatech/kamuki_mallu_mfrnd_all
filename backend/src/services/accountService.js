import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Content from "../models/Content.js";
import Media from "../models/Media.js";
import Device from "../models/Device.js";
import PayoutMethod from "../models/PayoutMethod.js";
import WithdrawalRequest from "../models/WithdrawalRequest.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { recordSignupBonusClaim } from "./bonusService.js";
import { deleteObject, isConfigured as storageConfigured } from "./storage/providers/s3.js";
import { isUserBusy } from "../realtime/callRegistry.js";
import { findSessionsForUser } from "../realtime/chatRegistry.js";
import { getIo } from "../realtime/index.js";
import { audit } from "./auditService.js";
import appLogger from "../utils/appLogger.js";
import { AppError } from "../utils/AppError.js";

export const DELETED_NAME = "Deleted user";

/**
 * Self-service account deletion (store requirement). An ANONYMISING delete, not a row
 * removal: the User document stays as a "Deleted user" tombstone because calls, chat
 * threads, subscriptions and the wallet ledger all reference it, and other people's history
 * must keep rendering. Everything that identifies the person is removed:
 *
 *   - phone, Google / Apple id, email, date of birth and photo come off the account. Freeing the phone means
 *     the same number (or Google / Apple account) can sign up again as a brand-new account.
 *   - a creator's public profile is scrubbed and suspended, so discovery, calls and chat
 *     refuse them through the same `verification.state` gate an admin suspension uses.
 *   - their posts and uploaded media are soft-deleted (hidden everywhere at once) and the
 *     S3 objects removed in the background.
 *   - push devices and payout methods (sealed bank / UPI details) are deleted outright.
 *   - a hash of the phone / Google / Apple id is kept if the account had a welcome bonus,
 *     so signing up again on the same identity doesn't pay the bonus twice.
 *
 * Wallet balance and ledger rows are kept, unowned, as financial records. Any remaining
 * balance is forfeited — the app warns about that before calling this.
 */
export const deleteOwnAccount = async (userId, { ip } = {}) => {
  const user = await User.findById(userId);
  if (!user || user.deletedAt) throw new AppError(404, "account not found");
  if (user.role === "admin") throw new AppError(403, "admin accounts cannot be self-deleted");

  // Money in flight to the creator: deleting now would orphan a payout an admin still has
  // to settle or reject. They can cancel a pending one themselves, then delete.
  const inFlight = await WithdrawalRequest.exists({
    userId,
    status: { $in: ["pending", "processing"] },
  });
  if (inFlight) {
    throw new AppError(409, "you have a withdrawal in progress — wait for it to finish or cancel it first");
  }
  if (isUserBusy(userId) || findSessionsForUser(userId).length > 0) {
    throw new AppError(409, "end your active call or chat before deleting your account");
  }

  const now = new Date();
  const media = await Media.find({ ownerId: userId, deletedAt: null }).select("s3Key").lean();

  // The phone / Google / Apple id is about to be freed for a new signup. If this account was
  // paid a welcome bonus, remember (hashed) that the identity had it, so signing up again
  // doesn't pay it twice. Accounts paid since claims existed already have one; this covers
  // the ones paid before.
  if (await WalletTransaction.exists({ userId: user._id, type: "signup_bonus" })) {
    await recordSignupBonusClaim(user);
  }

  // The raw collection, not the model: `phone` is immutable and required for this role,
  // and removing it is exactly the point.
  await User.collection.updateOne(
    { _id: user._id },
    {
      $set: { name: DELETED_NAME, deletedAt: now, profilePhotoId: null },
      $unset: { phone: "", googleId: "", appleId: "", email: "", dateOfBirth: "", phoneVerifiedAt: "" },
    }
  );

  if (user.role === "service_provider") {
    await ServiceProviderProfile.updateOne(
      { userId },
      {
        $set: {
          displayName: DELETED_NAME,
          languages: [],
          categories: [],
          "verification.state": "rejected",
          "verification.rejectionReason": "account deleted",
        },
        $unset: { bio: "", profilePhotoId: "", coverPhotoId: "", gender: "", dateOfBirth: "" },
      }
    );
    await Content.updateMany(
      { creatorId: userId, deletedAt: null },
      { $set: { deletedAt: now, publishedAt: null } }
    );
  }

  await Media.updateMany({ ownerId: userId, deletedAt: null }, { $set: { deletedAt: now } });
  await Device.deleteMany({ userId });
  await PayoutMethod.deleteMany({ userId });

  await audit({ action: "account_deleted", meta: { userId: user._id.toString(), role: user.role }, ip });
  appLogger.info(`Account ${userId} deleted by its owner`, "ACCOUNT");

  disconnectSockets(userId);
  purgeObjects(media.map((m) => m.s3Key));
};

/** Drop the account's live sockets so the deleted session can't keep using realtime. */
const disconnectSockets = (userId) => {
  const io = getIo();
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.user?.id === String(userId)) socket.disconnect(true);
  }
};

/** Best-effort, never awaited: the rows are already hidden, and the S3 lifecycle is a backstop. */
const purgeObjects = (keys) => {
  if (keys.length === 0 || !storageConfigured()) return;
  Promise.allSettled(keys.map((key) => deleteObject(key))).then((results) => {
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0) appLogger.warn(`${failed}/${keys.length} media objects not deleted from S3`, "ACCOUNT");
  });
};
