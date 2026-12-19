import mongoose from "mongoose";

// Exactly one thread per (user, creator) pair. The thread is the durable conversation;
// billing happens in ChatSession, which comes and goes inside it.
const chatThreadSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },

    // Denormalised for the inbox list, which must not need a per-thread message query.
    lastMessageAt: { type: Date, default: Date.now },
    lastMessagePreview: { type: String, maxlength: 200 },

    unreadForUser: { type: Number, default: 0 },
    unreadForCreator: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

chatThreadSchema.index({ userId: 1, creatorId: 1 }, { unique: true });
chatThreadSchema.index({ userId: 1, lastMessageAt: -1 });
chatThreadSchema.index({ creatorId: 1, lastMessageAt: -1 });

export default mongoose.model("ChatThread", chatThreadSchema);
