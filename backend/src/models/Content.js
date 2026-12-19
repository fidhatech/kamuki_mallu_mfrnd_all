import mongoose from "mongoose";

// A creator's post. The creator decides, per item, whether it is open to everyone, part of
// what a subscription buys, or sold individually — and, when sold, whether the unlock is
// permanent or runs out.
const contentSchema = new mongoose.Schema(
  {
    creatorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    caption: { type: String, trim: true, maxlength: 2000 },
    mediaIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Media" }],
      required: true,
      validate: {
        validator: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 10,
        message: "a post needs between 1 and 10 media items",
      },
    },
    // The blurred / teaser image shown to someone who is not entitled. Without one, a locked
    // post renders as an empty box.
    previewMediaId: { type: mongoose.Schema.Types.ObjectId, ref: "Media" },

    visibility: {
      type: String,
      enum: ["public", "subscribers", "paid"],
      required: true,
      default: "public",
    },
    priceCredits: { type: Number, min: 0 },
    unlockMode: { type: String, enum: ["permanent", "timed"], default: "permanent" },
    unlockDurationHours: { type: Number, min: 1 },

    // Default-allow: a post is live the moment it is created. `pending` stays in the enum
    // for a future review queue; today only an admin takedown sets `rejected`.
    moderationState: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      required: true,
      default: "approved",
    },
    // What actually makes a post visible. Set at creation, cleared by a takedown, and
    // restored to a NEW timestamp if an admin puts it back.
    publishedAt: { type: Date, default: Date.now },

    stats: {
      viewCount: { type: Number, default: 0 },
      unlockCount: { type: Number, default: 0 },
      earnedCredits: { type: Number, default: 0 },
    },

    deletedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

contentSchema.index({ creatorId: 1, publishedAt: -1 });
contentSchema.index({ moderationState: 1, createdAt: -1 });
// The subscribed-creator feed: creator set, published only, newest first.
contentSchema.index({ publishedAt: -1, _id: -1 });

export default mongoose.model("Content", contentSchema);
