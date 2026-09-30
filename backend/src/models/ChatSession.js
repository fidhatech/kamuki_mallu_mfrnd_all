import mongoose from "mongoose";

// Deliberately parallel to Call, because it is the same problem: a timed, per-minute-billed
// conversation between a payer and a payee, which can end for the same set of reasons.
const chatSessionSchema = new mongoose.Schema(
  {
    threadId: { type: mongoose.Schema.Types.ObjectId, ref: "ChatThread", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["active", "ended"], required: true, default: "active" },

    // Fixed at start: a mid-session price change never applies to a session in progress.
    ratePerMinuteSnapshot: { type: Number, required: true, min: 0 },
    // The platform's cut at the moment the session began; a later commission change never
    // reprices a session already running.
    commissionPctSnapshot: { type: Number, default: 0, min: 0, max: 100 },
    // How many seconds one `ratePerMinuteSnapshot` charge bought (the field name predates
    // billing blocks); `minutesBilled` counts blocks. 60 for every session before blocks.
    billingBlockSecondsSnapshot: { type: Number, default: 60, min: 1 },
    minutesBilled: { type: Number, default: 0 },

    startedAt: { type: Date, required: true, default: Date.now },
    endedAt: { type: Date },
    endReason: {
      type: String,
      enum: ["ended_by_participant", "insufficient_balance", "idle_timeout", "server_restart"],
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

chatSessionSchema.index({ threadId: 1, createdAt: -1 });
chatSessionSchema.index({ userId: 1, createdAt: -1 });
chatSessionSchema.index({ creatorId: 1, createdAt: -1 });
chatSessionSchema.index({ status: 1 });
// Same reasoning as Call's plain createdAt index: admin's dashboard analytics time series
// aggregates over a date range with no thread/user/creator filter at all.
chatSessionSchema.index({ createdAt: -1 });

export default mongoose.model("ChatSession", chatSessionSchema);
