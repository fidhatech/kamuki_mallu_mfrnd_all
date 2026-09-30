import mongoose from "mongoose";

// Single row: the admin-editable withdrawal policy (minimum payout, what a creator is paid per
// coin, percentage fee) — a runtime DB setting, not a hardcoded constant, so the admin console can tune it with
// no redeploy. Defaults are placeholders, tuned via the console after launch.
const payoutPolicySchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    minimumCredits: { type: Number, required: true, default: 500, min: 0 },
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
