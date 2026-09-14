import mongoose from "mongoose";

// One model and one upload pipeline for every uploaded object. Separate models per media
// type would mean three near-identical presign flows drifting apart.
const mediaSchema = new mongoose.Schema(
  {
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    kind: {
      type: String,
      enum: ["profile_photo", "cover_photo", "content", "chat_attachment", "voice_sample"],
      required: true,
    },
    s3Key: { type: String, required: true, unique: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },

    // Client-supplied hints so the app can lay out a placeholder before the bytes arrive.
    width: { type: Number },
    height: { type: Number },
    durationSec: { type: Number },

    // A presigned upload can be issued and never completed, so a row starts life as
    // `pending` and is confirmed by the client afterwards. Unconfirmed rows are swept.
    status: { type: String, enum: ["pending", "uploaded", "failed"], required: true, default: "pending" },
    // Default-allow: media is visible as soon as it is uploaded. `pending` stays in the
    // enum so a real review queue can be switched on later without a migration, but nothing
    // sets it today — an admin takedown moves a row straight to `rejected`.
    moderationState: {
      type: String,
      enum: ["not_required", "pending", "approved", "rejected"],
      required: true,
      default: "approved",
    },

    // Set only for chat attachments (+CHAT_MEDIA_TTL_HOURS). The TTL index below is one of
    // three layers that expire chat media; the API refuses to serve an expired row first,
    // so the app stops showing it on time regardless of when Mongo or S3 sweep.
    expiresAt: { type: Date },
    deletedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

mediaSchema.index({ ownerId: 1, createdAt: -1 });
mediaSchema.index({ kind: 1, moderationState: 1, createdAt: -1 });
mediaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("Media", mediaSchema);
