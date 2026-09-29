import mongoose from "mongoose";

// Single row: the admin-editable withdrawal policy (minimum payout, credit->INR rate, platform
// fee) — a runtime DB setting, not a hardcoded constant, so the admin console can tune it with
// no redeploy. Defaults are placeholders, tuned via the console after launch.
const payoutPolicySchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    minimumCredits: { type: Number, required: true, default: 500, min: 0 },
    creditToMinor: { type: Number, required: true, default: 100, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    feeMinor: { type: Number, required: true, default: 0, min: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PayoutPolicy", payoutPolicySchema);
