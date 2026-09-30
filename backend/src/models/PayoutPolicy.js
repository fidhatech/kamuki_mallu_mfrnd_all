import mongoose from "mongoose";

// Single row: the admin-editable withdrawal policy (minimum payout, what a creator is paid per
// coin, percentage fee) — a runtime DB setting, not a hardcoded constant, so the admin console can tune it with
// no redeploy. Defaults are placeholders, tuned via the console after launch.
const payoutPolicySchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    minimumCredits: { type: Number, required: true, default: 500, min: 0 },
    // What a creator is paid on withdrawal: `amountMinor` paise for every `credits` coins
    // ("1200 coins = ₹50"). A ratio because bulk rates aren't whole paise per coin.
    payoutRate: {
      credits: { type: Number, min: 1 },
      amountMinor: { type: Number, min: 0 },
    },
    // Legacy per-coin rate, read as { credits: 1, amountMinor: it } until payoutRate is set, and
    // kept as the rounded per-coin value for app builds that only know this field.
    creditToMinor: { type: Number, required: true, default: 100, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    // The platform's fee on each withdrawal, as a percent of the rupee value of the coins
    // withdrawn (up to two decimals). Replaced a flat fee in paise.
    feePercent: { type: Number, required: true, default: 0, min: 0, max: 100 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PayoutPolicy", payoutPolicySchema);
