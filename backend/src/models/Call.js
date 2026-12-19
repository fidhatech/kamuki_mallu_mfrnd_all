import mongoose from "mongoose";

const callSchema = new mongoose.Schema(
  {
    callerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    providerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    callType: { type: String, enum: ["audio", "video"], required: true },
    status: {
      type: String,
      enum: ["ringing", "accepted", "rejected", "missed", "cancelled", "ongoing", "ended"],
      required: true,
      default: "ringing",
    },
    ratePerMinuteSnapshot: { type: Number, required: true, min: 0 },
    // The platform's cut at the moment the session began; a later commission change never
    // reprices a session already running.
    commissionPctSnapshot: { type: Number, default: 0, min: 0, max: 100 },
    // How many seconds one `ratePerMinuteSnapshot` charge bought (the field name predates
    // billing blocks); `minutesBilled` counts blocks. 60 for every session before blocks.
    billingBlockSecondsSnapshot: { type: Number, default: 60, min: 1 },
    minutesBilled: { type: Number, default: 0 },
    endReason: {
      type: String,
      enum: ["ended_by_participant", "insufficient_balance", "server_restart"],
    },
    startedAt: { type: Date },
    endedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

callSchema.index({ callerId: 1, createdAt: -1 });
callSchema.index({ providerId: 1, createdAt: -1 });
// admin's dashboard analytics time series aggregates over a date range with no caller/provider
// filter at all (`Call.aggregate([{ $match: { createdAt: { $gte: since } } }, ...])`) — neither
// index above has createdAt as its leading key, so that query collection-scans without this.
callSchema.index({ createdAt: -1 });

export default mongoose.model("Call", callSchema);
