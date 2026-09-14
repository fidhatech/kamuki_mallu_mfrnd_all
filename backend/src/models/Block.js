import mongoose from "mongoose";

// A block hard-fails chat, calls, and subscription purchase in BOTH directions — the
// blocker must not be reachable by the blocked party, and the blocked party must not be
// able to spend money reaching them either.
const blockSchema = new mongoose.Schema(
  {
    blockerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    blockedId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reason: { type: String, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

blockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });
blockSchema.index({ blockerId: 1, createdAt: -1 });

export default mongoose.model("Block", blockSchema);
