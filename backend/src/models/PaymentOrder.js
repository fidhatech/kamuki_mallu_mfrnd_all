import mongoose from "mongoose";

// One row per top-up attempt, across every provider (dev, razorpay, ...). Adding a new
// gateway is a new file under services/topup/providers, never a schema change here.
const paymentOrderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // What the user gets, and what they pay for it. amountMinor is in the smallest currency
    // unit (paise, cents) — floats have no place in a money column.
    credits: { type: Number, required: true, min: 1 },
    amountMinor: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "INR" },
    packageId: { type: String },

    provider: { type: String, required: true, default: "dev" },
    providerOrderId: { type: String },
    providerPaymentId: { type: String },
    // The provider's runtime mode (test/live) this order actually ran under, pinned at
    // creation time — NOT re-derived from whatever the admin console has active later, since
    // that can change between an order being created and it being verified or refunded.
    // Undefined for a provider (like dev) with no such concept.
    mode: { type: String, enum: ["test", "live"] },

    status: {
      type: String,
      enum: ["created", "paid", "failed", "refunded"],
      required: true,
      default: "created",
    },
    paidAt: { type: Date },
    failureReason: { type: String },

    refundId: { type: String },
    refundedAt: { type: Date },
    refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

paymentOrderSchema.index({ userId: 1, createdAt: -1 });
paymentOrderSchema.index(
  { provider: 1, providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: "string" } } }
);

export default mongoose.model("PaymentOrder", paymentOrderSchema);
