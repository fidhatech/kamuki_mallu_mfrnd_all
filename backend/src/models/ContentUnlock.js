import mongoose from "mongoose";

// Proof that a user bought access to one post.
const contentUnlockSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    contentId: { type: mongoose.Schema.Types.ObjectId, ref: "Content", required: true },
    creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // Snapshot — a later price change never alters what was bought.
    pricePaid: { type: Number, required: true, min: 0 },
    // What the creator was credited (pricePaid net of the platform's cut); unset on rows from
    // before commission, when the two were equal.
    creatorCredits: { type: Number, min: 0 },
    unlockedAt: { type: Date, required: true, default: Date.now },
    // null means permanent. A timed unlock that lapses is re-purchased by UPDATING this row,
    // which is why the pair below is unique rather than a growing pile of receipts.
    expiresAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

contentUnlockSchema.index({ userId: 1, contentId: 1 }, { unique: true });
contentUnlockSchema.index({ userId: 1, createdAt: -1 });
contentUnlockSchema.index({ creatorId: 1, createdAt: -1 });

export default mongoose.model("ContentUnlock", contentUnlockSchema);
