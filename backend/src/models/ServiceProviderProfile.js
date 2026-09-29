import mongoose from "mongoose";

// The creator's whole public identity and rulebook. The organising principle of Phase 5 is
// that the creator sets their own terms, so pricing, access and availability all live here
// and accessService reads them rather than each call site re-deriving the rules.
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

    // Credits are integers, and walletService rejects a non-integer amount — so a fractional
    // rate would not fail at save time, it would fail every billing tick. Hence min 0 here
    // and an integer check at the API boundary.
    pricing: {
      audioPerMinute: { type: Number, default: 0, min: 0 },
      videoPerMinute: { type: Number, default: 0, min: 0 },
      chatPerMinute: { type: Number, default: 0, min: 0 },
      subscriptionWeekly: { type: Number, default: 0, min: 0 },
      // Same schedule every day, UTC minute-of-day. Business-rule validation (no overlap,
      // integer rates) lives in pricingScheduleService.validateTimeSlots — schema-level
      // constraints alone can't express "no two slots overlap".
      timeSlots: {
        type: [
          {
            _id: false,
            startMinute: { type: Number, required: true, min: 0, max: 1439 },
            endMinute: { type: Number, required: true, min: 1, max: 1440 },
            audioPerMinute: { type: Number, min: 0 },
            videoPerMinute: { type: Number, min: 0 },
            chatPerMinute: { type: Number, min: 0 },
          },
        ],
        default: [],
      },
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
    // pricing + availability steps are done. `pricing` defaults to all-zero and `availability`
    // defaults to accepting everything, so neither on its own tells you whether a creator ever
    // deliberately visited those steps or is just sitting on defaults — this flag is the only
    // source of truth for that, and `authService`'s `profileComplete` check reads it directly.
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
