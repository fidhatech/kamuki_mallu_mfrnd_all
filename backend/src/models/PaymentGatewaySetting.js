import mongoose from "mongoose";

// One document per provider that has a runtime-switchable mode. Existing so that flipping
// Razorpay between test and live is an admin-console action, not a redeploy: env vars hold
// both key pairs, this collection holds which one is active right now.
const paymentGatewaySettingSchema = new mongoose.Schema(
  {
    provider: { type: String, required: true, unique: true },
    mode: { type: String, enum: ["test", "live"], required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

export default mongoose.model("PaymentGatewaySetting", paymentGatewaySettingSchema);
