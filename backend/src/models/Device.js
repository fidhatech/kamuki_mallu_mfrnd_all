import mongoose from "mongoose";

// One row per push token. A token belongs to exactly one physical app install, so it is unique:
// re-registering it (a different account signing in on the same phone) moves the row to the new
// userId instead of leaving the old account still subscribed to that phone.
//
// `ios_voip` is an APNs PushKit token, not an FCM one: it only ever receives an incoming call
// (apns provider), and must never be handed to FCM, which would reject it and prune it.
export const PLATFORMS = ["android", "ios", "ios_voip"];
export const VOIP_PLATFORM = "ios_voip";

const deviceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    token: { type: String, required: true, unique: true, maxlength: 4096 },
    platform: { type: String, enum: PLATFORMS, required: true },
    lastSeenAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: true } }
);

// Every send fans out to all of a user's devices.
deviceSchema.index({ userId: 1 });

export default mongoose.model("Device", deviceSchema);
