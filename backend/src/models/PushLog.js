import mongoose from "mongoose";

// One row per logical send (one notification to one or more users), so the admin console can
// answer "did the push go out?" without reading server logs. Expires after 30 days.
const pushLogSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    // Recipients for a single-user send; a fan-out stores only the count.
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    recipientCount: { type: Number, required: true, default: 0 },
    tokenCount: { type: Number, required: true, default: 0 },
    successCount: { type: Number, required: true, default: 0 },
    failureCount: { type: Number, required: true, default: 0 },
    prunedCount: { type: Number, required: true, default: 0 },
    // "sent" | "no_devices" | "unconfigured" | "error"
    outcome: { type: String, required: true },
    error: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

pushLogSchema.index({ createdAt: -1, _id: -1 });
pushLogSchema.index({ userId: 1, createdAt: -1 });
pushLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default mongoose.model("PushLog", pushLogSchema);
