import mongoose from "mongoose";

// A creator's bank account or UPI id, verified via Fund Account Validation before it can ever
// receive a payout. Raw account details are sealed at rest (secretBox, "fidha-payout-v1" domain)
// — only `label` (masked for display) is ever read back by an API response.
const payoutMethodSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["bank_account", "upi"], required: true },
    label: { type: String, required: true },
    detailsSealed: { type: String, required: true },
    verified: { type: Boolean, default: false },
    isDefault: { type: Boolean, default: false },
    // Which provider validated this method — pinned at creation, same reasoning as
    // PaymentOrder.mode: never re-resolved from "whatever is active now" later.
    provider: { type: String, enum: ["manual", "razorpayx"], required: true },
    providerContactId: { type: String },
    providerFundAccountId: { type: String },
    validationStatus: { type: String, enum: ["pending", "completed", "failed"] },
    validationRef: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

payoutMethodSchema.index({ userId: 1, createdAt: -1 });
payoutMethodSchema.index(
  { userId: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true } }
);

export default mongoose.model("PayoutMethod", payoutMethodSchema);
