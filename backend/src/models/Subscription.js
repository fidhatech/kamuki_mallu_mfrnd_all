import mongoose from "mongoose";

// A weekly subscription to one creator, paid from the wallet.
//
// Expiry is evaluated on READ (`expiresAt > now`), never by waiting for a sweeper: a
// subscription that lapses at 3am must not stay valid until a cron job happens to run. The
// scheduled job that flips `status` to "expired" exists for reporting hygiene only, and
// correctness never depends on it having run.
const subscriptionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: {
      type: String,
      enum: ["active", "expired", "cancelled"],
      required: true,
      default: "active",
    },
    // Snapshot at purchase — a later price change never alters what was bought.
    priceCredits: { type: Number, required: true, min: 0 },
    // What the creator was credited for the latest payment (priceCredits net of the platform's
    // cut). The creator is shown this, never priceCredits. Unset on rows from before commission,
    // when the two were equal.
    creatorCredits: { type: Number, min: 0 },
    // Days the latest payment bought (admin-set, per creator). Unset on rows from before the
    // period was configurable, when it was always 7.
    periodDays: { type: Number, min: 1 },
    startedAt: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
    autoRenew: { type: Boolean, default: false },
    cancelledAt: { type: Date },
    // Set by the daily expiring-soon sweep so one period is announced once. Cleared on renewal,
    // because the renewed period is a new one to warn about.
    expiryNotifiedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

subscriptionSchema.index({ userId: 1, createdAt: -1 });
subscriptionSchema.index({ creatorId: 1, createdAt: -1 });
// The expiring-soon sweep: live rows ending inside the warning window, not yet announced.
subscriptionSchema.index({ expiresAt: 1, status: 1 });

// One ACTIVE subscription per pair, enforced by the database rather than by a read-then-write
// race in the service. Partial, so the expired and cancelled history of the same pair is
// still allowed to accumulate.
subscriptionSchema.index(
  { userId: 1, creatorId: 1 },
  { unique: true, partialFilterExpression: { status: "active" } }
);

export default mongoose.model("Subscription", subscriptionSchema);
