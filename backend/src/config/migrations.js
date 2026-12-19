import mongoose from "mongoose";
import { syncCreatorsToPlatform } from "../services/platformPricingService.js";
import appLogger from "../utils/appLogger.js";
import { legacyClientApp } from "../utils/clientApp.js";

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

/**
 * Audio and video availability used to be one `availability.acceptingCalls` switch. This copies
 * it into the two per-type flags for every profile saved before the split, so a creator who had
 * calls off stays off for both and nobody's availability changes on upgrade.
 *
 * Idempotent: it only matches profiles still missing a per-type flag.
 */
export const migrateCallAvailability = async () => {
  const collection = mongoose.connection.collection("serviceproviderprofiles");
  const result = await collection.updateMany(
    {
      $or: [
        { "availability.acceptingAudioCalls": { $exists: false } },
        { "availability.acceptingVideoCalls": { $exists: false } },
      ],
    },
    [
      {
        $set: {
          "availability.acceptingAudioCalls": {
            $ifNull: ["$availability.acceptingAudioCalls", { $ifNull: ["$availability.acceptingCalls", true] }],
          },
          "availability.acceptingVideoCalls": {
            $ifNull: ["$availability.acceptingVideoCalls", { $ifNull: ["$availability.acceptingCalls", true] }],
          },
        },
      },
    ]
  );
  if (result.modifiedCount) {
    appLogger.info(`Split call availability into audio/video on ${result.modifiedCount} creator profile(s)`, "DB");
  }
  return result.modifiedCount;
};

/**
 * Prices and commission moved from the creator to the admin: the platform sets them, and a
 * per-creator `pricingOverride` / `commissionOverride` is the only exception. On the first
 * boot no overrides exist, so this re-points every creator at the platform values — which is
 * the intended reset of the prices creators had set themselves — and drops the retired
 * time-of-day schedule. On every later boot it only repairs drift from an interrupted
 * platform change. Idempotent.
 */
export const migrateAdminPricing = async () => {
  const collection = mongoose.connection.collection("serviceproviderprofiles");
  await collection.updateMany(
    { "pricing.timeSlots": { $exists: true } },
    { $unset: { "pricing.timeSlots": "" } }
  );
  await syncCreatorsToPlatform();
};

/**
 * Member accounts became per-app (see utils/clientApp.js). Every member account created before
 * that belongs to LEGACY_CLIENT_APP, the one app that existed — label them so the per-app
 * sign-in lookup finds them. Creators stay unlabelled: they sign in to every app.
 *
 * Idempotent: it only matches members still missing `app`.
 */
export const migrateMemberApps = async () => {
  const app = legacyClientApp();
  const result = await mongoose.connection
    .collection("users")
    .updateMany({ role: "user", app: { $exists: false } }, { $set: { app } });

  if (result.modifiedCount) {
    appLogger.info(`Labelled ${result.modifiedCount} existing member account(s) as app "${app}"`, "DB");
  }
  return result.modifiedCount;
};
