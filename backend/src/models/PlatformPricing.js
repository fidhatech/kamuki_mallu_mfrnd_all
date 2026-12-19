import mongoose from "mongoose";

// Single row: the platform-wide prices and commission every creator follows unless an admin
// overrides that one field on their profile. Creators never set their own prices.
//
// Prices have NO default on purpose: an unset price means the feature is unavailable, not
// free — a fresh deploy must not quietly start giving calls away. An admin sets 0 explicitly
// to make something free. Commission defaults to 0% (the creator keeps everything).
const price = { type: Number, min: 0, default: null };
const percent = { type: Number, min: 0, max: 100, default: 0 };
// A timed stream's price buys one block of this many seconds, charged as the block starts.
const block = { type: Number, min: 1, max: 86_400, default: 60 };

const platformPricingSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    pricing: {
      audioPerMinute: price,
      videoPerMinute: price,
      chatPerMinute: price,
      subscriptionWeekly: price,
    },
    billingBlockSeconds: {
      audio: block,
      video: block,
      chat: block,
    },
    // How long one subscription payment (`pricing.subscriptionWeekly` — the name predates
    // configurable periods) grants access for.
    subscriptionPeriodDays: { type: Number, min: 1, max: 365, default: 7 },
    commission: {
      audio: percent,
      video: percent,
      chat: percent,
      subscription: percent,
      content: percent,
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PlatformPricing", platformPricingSchema);
