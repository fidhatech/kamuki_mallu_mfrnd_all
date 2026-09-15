import mongoose from "mongoose";

const walletTransactionSchema = new mongoose.Schema(
  {
    walletId: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // One vocabulary for every credit movement in the product. Each billable feature has a
    // matching debit/credit pair, written together inside one transaction — the creator's
    // earnings for a feature are exactly the sum of its *_credit rows.
    type: {
      type: String,
      enum: [
        "seed",
        "topup",
        "topup_reversal",
        "call_debit",
        "call_credit",
        "chat_debit",
        "chat_credit",
        "content_debit",
        "content_credit",
        "subscription_debit",
        "subscription_credit",
      ],
      required: true,
    },
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    reference: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletTransactionSchema.index({ walletId: 1, createdAt: -1 });
walletTransactionSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("WalletTransaction", walletTransactionSchema);
