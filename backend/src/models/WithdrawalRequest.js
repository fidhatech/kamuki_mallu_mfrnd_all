import mongoose from "mongoose";

// One row per payout request against a creator's wallet balance. Credits are debited and held
// at creation, not at settlement — see payoutService.createRequest.
const withdrawalRequestSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    credits: { type: Number, required: true, min: 1 },
    amountMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    payoutMethodId: { type: mongoose.Schema.Types.ObjectId, ref: "PayoutMethod", required: true },
    // Snapshotted at request time so editing/removing the method later never corrupts history.
    payoutMethodLabel: { type: String, required: true },
    // Pinned at creation — never re-resolved from "whatever is active now" at settlement.
    provider: { type: String, enum: ["manual", "razorpayx"], required: true },
    providerPayoutId: { type: String },
    // pending: held, awaiting admin action. processing: sent, awaiting a terminal outcome.
    // paid: settled. rejected: admin declined before sending. failed: provider rejected/
    // reversed/failed it after sending. cancelled: creator cancelled while still pending.
    status: {
      type: String,
      enum: ["pending", "processing", "paid", "rejected", "failed", "cancelled"],
      required: true,
      default: "pending",
    },
    rejectionReason: { type: String },
    requestedAt: { type: Date, default: Date.now },
    settledAt: { type: Date },
    // Sent as X-Payout-Idempotency on every razorpayx payout create call, so a retried send is
    // provably a no-op rather than a second payout.
    idempotencyKey: { type: String, required: true, unique: true },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

withdrawalRequestSchema.index({ userId: 1, createdAt: -1 });
withdrawalRequestSchema.index({ status: 1, createdAt: -1 });
withdrawalRequestSchema.index(
  { provider: 1, providerPayoutId: 1 },
  { unique: true, partialFilterExpression: { providerPayoutId: { $type: "string" } } }
);

export default mongoose.model("WithdrawalRequest", withdrawalRequestSchema);
