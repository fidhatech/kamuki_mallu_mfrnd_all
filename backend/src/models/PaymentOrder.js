import mongoose from "mongoose";

// Gateway-ready stub. No real payment provider is wired in this phase — the point of the
// model is that adding Razorpay or Stripe later is a new file under services/topup/providers,
// not a schema change.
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

    status: {
      type: String,
      enum: ["created", "paid", "failed", "refunded"],
      required: true,
      default: "created",
    },
    paidAt: { type: Date },
    failureReason: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

paymentOrderSchema.index({ userId: 1, createdAt: -1 });
paymentOrderSchema.index(
  { provider: 1, providerOrderId: 1 },
  { unique: true, partialFilterExpression: { providerOrderId: { $type: "string" } } }
);

export default mongoose.model("PaymentOrder", paymentOrderSchema);
