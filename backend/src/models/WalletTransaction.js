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
        "withdrawal_debit",
        "withdrawal_refund",
      ],
      required: true,
    },
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    reference: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

walletTransactionSchema.index({ userId: 1, createdAt: -1 });
// This is the single busiest collection in the app — every call/chat billing tick, content
// unlock, subscription and top-up writes a row, and it is read back constantly. Every
// aggregate against it (getEarnings, admin platform stats, analytics, insights, both
// leaderboards) filters by `type`, and several of those (platform-wide stats/analytics) filter
// by `type` alone with no `userId` at all — without this, those scan the whole collection.
walletTransactionSchema.index({ type: 1, createdAt: -1 });
walletTransactionSchema.index({ userId: 1, type: 1, createdAt: -1 });
// NOTE: there used to be a `{ walletId: 1, createdAt: -1 }` index here. Nothing in the
// codebase ever queries by walletId (every read filters by userId) — it was pure write-cost
// dead weight on this collection. Removed; ensureWalletTransactionIndexes() (src/config/
// indexes.js, called from index.js on startup) drops it from any database that already built
// it, since Mongoose's default autoIndex only ever ADDS newly-declared indexes, never removes
// ones no longer in the schema.

export default mongoose.model("WalletTransaction", walletTransactionSchema);
