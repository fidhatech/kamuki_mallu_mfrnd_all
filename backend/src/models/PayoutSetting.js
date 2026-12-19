import mongoose from "mongoose";

// Single row: which payout provider is currently active. No test/live split here (RazorpayX
// Fund Account Validation has no sandbox equivalent) — "manual" fills the safe-default role
// "test" plays for topups.
const payoutSettingSchema = new mongoose.Schema(
  {
    singleton: { type: String, required: true, unique: true, default: "singleton" },
    provider: { type: String, enum: ["manual", "razorpayx"], required: true, default: "manual" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PayoutSetting", payoutSettingSchema);
