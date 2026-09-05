import mongoose from "mongoose";
import appLogger from "../utils/appLogger.js";

/**
 * Phase 5 moved the creator's two flat rates into `pricing.*` alongside the two new prices.
 * A creator's rates are what the billing snapshot reads, so they have to survive the upgrade
 * exactly — this lifts them in place and drops the originals.
 *
 * Idempotent: it only matches documents that still carry a legacy field, so a second run
 * migrates nothing. Runs at startup, before anything reads a profile.
 */
export const migrateProviderPricing = async () => {
  const collection = mongoose.connection.collection("serviceproviderprofiles");

  const result = await collection.updateMany(
    { $or: [{ ratePerMinuteAudio: { $exists: true } }, { ratePerMinuteVideo: { $exists: true } }] },
    [
      {
        $set: {
          pricing: {
            // $ifNull twice: a legacy document may carry only one of the two rates, and a
            // half-migrated one may already have a pricing subdocument worth preserving.
            audioPerMinute: {
              $ifNull: ["$ratePerMinuteAudio", { $ifNull: ["$pricing.audioPerMinute", 0] }],
            },
            videoPerMinute: {
              $ifNull: ["$ratePerMinuteVideo", { $ifNull: ["$pricing.videoPerMinute", 0] }],
            },
            chatPerMinute: { $ifNull: ["$pricing.chatPerMinute", 0] },
            subscriptionWeekly: { $ifNull: ["$pricing.subscriptionWeekly", 0] },
          },
        },
      },
      { $unset: ["ratePerMinuteAudio", "ratePerMinuteVideo"] },
    ]
  );

  if (result.modifiedCount) {
    appLogger.info(
      `Migrated ${result.modifiedCount} creator profile(s) to pricing.* (Phase 5)`,
      "DB"
    );
  }

  return result.modifiedCount;
};
