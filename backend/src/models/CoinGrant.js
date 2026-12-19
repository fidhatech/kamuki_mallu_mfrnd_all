import mongoose from "mongoose";

// One admin action that gave (or took) coins: a single account, a picked list, everyone in a
// role, or a segment. It is the history the console shows, the progress of a bulk grant, and
// the resume point after a restart — every ledger row it writes carries this grant's id as its
// `reference`, so re-running a grant skips anyone already paid.
const coinGrantSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["grant", "deduct"], required: true },
    // Per recipient. Always positive; `kind` says which way it moves.
    amount: { type: Number, required: true, min: 1 },
    // Shown to each recipient (grant message or removal reason).
    message: { type: String, trim: true, maxlength: 200 },
    target: {
      mode: { type: String, enum: ["users", "all", "segment"], required: true },
      userIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
      roles: { type: [String], default: undefined },
      segment: {
        kind: { type: String, enum: ["joined_within", "never_topped_up", "no_spend_within"] },
        days: { type: Number, min: 1 },
      },
    },
    // Accounts created after the grant started are never swept into it.
    cutoff: { type: Date, required: true },
    status: { type: String, enum: ["running", "done", "interrupted"], required: true, default: "running" },
    recipients: { type: Number, default: 0 }, // counted when the grant starts
    processed: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    totalCredits: { type: Number, default: 0 }, // actually moved
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    finishedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

coinGrantSchema.index({ createdAt: -1, _id: -1 });
coinGrantSchema.index({ status: 1 });

export default mongoose.model("CoinGrant", coinGrantSchema);
