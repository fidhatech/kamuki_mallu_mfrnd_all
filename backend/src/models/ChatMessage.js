import mongoose from "mongoose";

const chatMessageSchema = new mongoose.Schema(
  {
    threadId: { type: mongoose.Schema.Types.ObjectId, ref: "ChatThread", required: true },
    senderId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["text", "image", "video", "system"], required: true },
    body: { type: String, maxlength: 4000 },
    mediaId: { type: mongoose.Schema.Types.ObjectId, ref: "Media" },

    // Which billed session this message belongs to, when there was one. Free chat has none.
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "ChatSession" },

    // The client's own id for the message, echoed back in the ack so an optimistic row can
    // be reconciled — and, via the unique index below, the thing that makes a retry on a
    // flaky connection idempotent instead of a duplicate message.
    clientMessageId: { type: String, maxlength: 100 },

    readAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

chatMessageSchema.index({ threadId: 1, createdAt: -1 });
chatMessageSchema.index(
  { threadId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } }
);

export default mongoose.model("ChatMessage", chatMessageSchema);
