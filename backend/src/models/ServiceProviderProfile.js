import mongoose from "mongoose";

// The creator's whole public identity and rulebook: pricing, commission, access and
// availability all live here and accessService reads them rather than each call site
// re-deriving the rules. Prices and commission are admin-set; the rest is the creator's.
const serviceProviderProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },

    displayName: { type: String, trim: true, maxlength: 80 },
    bio: { type: String, trim: true, maxlength: 500 },
    profilePhotoId: { type: mongoose.Schema.Types.ObjectId, ref: "Media" },
    coverPhotoId: { type: mongoose.Schema.Types.ObjectId, ref: "Media" },

    // A product convention ("creators are female") deliberately kept OUT of the role enum:
    // as a profile field it costs nothing today and needs no migration the first time the
    // product admits an exception, and it stays out of authorization decisions.
    gender: { type: String, enum: ["female", "male", "other"] },
    // Only a derived age is ever exposed publicly.
    dateOfBirth: { type: Date },

    languages: { type: [String], default: [] },
    categories: { type: [String], default: [] },

    // The EFFECTIVE prices — what billing, discovery and every serializer read. Only admins
    // set prices: each field is `pricingOverride.<field>` when that is set, else the platform
    // price (models/PlatformPricing.js), kept in sync by platformPricingService. Denormalised
    // so discovery can still sort and filter on price with an index. Unset means the feature
    // is not available (never "free" — free is an explicit 0).
    pricing: {
      audioPerMinute: { type: Number, min: 0 },
      videoPerMinute: { type: Number, min: 0 },
      chatPerMinute: { type: Number, min: 0 },
      subscriptionWeekly: { type: Number, min: 0 },
    },
    // Admin's per-creator exceptions to the platform price. Unset = follow the platform.
    pricingOverride: {
      audioPerMinute: { type: Number, min: 0 },
      videoPerMinute: { type: Number, min: 0 },
      chatPerMinute: { type: Number, min: 0 },
      subscriptionWeekly: { type: Number, min: 0 },
    },
    // How many seconds one `pricing.*PerMinute` charge buys for a timed stream (the field
    // names predate billing blocks: the price is per block, and a block defaults to a
    // minute). Effective value, same sync rule as `pricing`; snapshotted per session.
    billingBlockSeconds: {
      audio: { type: Number, min: 1, max: 86_400, default: 60 },
      video: { type: Number, min: 1, max: 86_400, default: 60 },
      chat: { type: Number, min: 1, max: 86_400, default: 60 },
    },
    billingBlockSecondsOverride: {
      audio: { type: Number, min: 1, max: 86_400 },
      video: { type: Number, min: 1, max: 86_400 },
      chat: { type: Number, min: 1, max: 86_400 },
    },
    // Days one `pricing.subscriptionWeekly` payment buys (the name predates configurable
    // periods). Effective value, same sync rule as `pricing`; snapshotted per purchase.
    subscriptionPeriodDays: { type: Number, min: 1, max: 365, default: 7 },
    subscriptionPeriodDaysOverride: { type: Number, min: 1, max: 365 },
    // The platform's cut of each stream, as a whole percent — effective value, same sync
    // rule as `pricing`. Snapshotted onto a call or chat session when it starts.
    commission: {
      audio: { type: Number, min: 0, max: 100, default: 0 },
      video: { type: Number, min: 0, max: 100, default: 0 },
      chat: { type: Number, min: 0, max: 100, default: 0 },
      subscription: { type: Number, min: 0, max: 100, default: 0 },
      content: { type: Number, min: 0, max: 100, default: 0 },
    },
    commissionOverride: {
      audio: { type: Number, min: 0, max: 100 },
      video: { type: Number, min: 0, max: 100 },
      chat: { type: Number, min: 0, max: 100 },
      subscription: { type: Number, min: 0, max: 100 },
      content: { type: Number, min: 0, max: 100 },
    },

    access: {
      audio: { type: String, enum: ["open", "subscribers_only"], default: "open" },
      video: { type: String, enum: ["open", "subscribers_only"], default: "open" },
      chat: { type: String, enum: ["open", "subscribers_only"], default: "open" },
    },

    // The creator's own toggles, distinct from socket presence: online but not accepting.
    // Audio and video are separate so a creator can take voice calls without ever being on
    // camera. `acceptingCalls` is kept as the derived "either call type" flag (see
    // utils/availability.js) for older app builds and the admin override, which send only it.
    availability: {
      acceptingCalls: { type: Boolean, default: true },
      // No schema default on purpose: Mongoose would hydrate one onto a pre-split profile and
      // report a creator with calls off as reachable. Unset means "follow acceptingCalls".
      acceptingAudioCalls: { type: Boolean },
      acceptingVideoCalls: { type: Boolean },
      acceptingChats: { type: Boolean, default: true },
      // Rings in a row this creator let go unanswered (missed, declined, or dropped by their
      // phone). At missedCallService's limit every switch above goes off; answering a call or
      // touching a switch resets it.
      missedCallStreak: { type: Number, default: 0, min: 0 },
      // When that limit last switched them off, for the app's "you were set offline" notice.
      // Cleared the next time they change their availability.
      autoOfflineAt: { type: Date },
    },

    // Default-allow: a creator is live as soon as they sign up. `unverified` and `pending`
    // remain in the enum so a real verification queue can be turned on later without a
    // migration; today the only transition that happens is an admin suspending someone,
    // which sets `rejected` and takes them out of discovery and off the call and chat paths.
    verification: {
      state: {
        type: String,
        enum: ["unverified", "pending", "approved", "rejected"],
        default: "approved",
      },
      voiceSampleId: { type: mongoose.Schema.Types.ObjectId, ref: "Media" },
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      reviewedAt: { type: Date },
      rejectionReason: { type: String },
    },

    // Denormalised counters — the feed sorts on these and cannot afford a count() per creator.
    stats: {
      subscriberCount: { type: Number, default: 0 },
      contentCount: { type: Number, default: 0 },
      totalEarnedCredits: { type: Number, default: 0 },
    },

    // Set once, by `POST /api/provider/me/complete-onboarding`, when the signup wizard's
    // steps are done. `availability` defaults to accepting everything, so it cannot tell you
    // whether a creator ever deliberately visited that step — this flag is the only source of
    // truth for that, and `authService`'s `profileComplete` check reads it directly.
    onboarded: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
);

// Discovery filters and sorts.
serviceProviderProfileSchema.index({ "verification.state": 1, "stats.subscriberCount": -1 });
serviceProviderProfileSchema.index({ "verification.state": 1, "pricing.audioPerMinute": 1 });
serviceProviderProfileSchema.index({ languages: 1 });
serviceProviderProfileSchema.index({ categories: 1 });

export default mongoose.model("ServiceProviderProfile", serviceProviderProfileSchema);
