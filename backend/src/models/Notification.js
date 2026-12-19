import mongoose from "mongoose";

// The in-app notification list ("Profile → Notifications"): one row per recipient per
// notification, written by pushService alongside the push itself — and written even when push
// is unconfigured or the phone never registered, because this list, unlike a push, is the
// record. Chat messages and call rings are NOT kept here: the chat inbox and the ring screen
// already are their lists.
const notificationSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: "", maxlength: 1000 },
    // The push's own data (ids the app deep-links with), as strings — the same map the push
    // carries, so a tap in the list and a tap on the push open the same place.
    data: { type: Map, of: String, default: {} },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// Newest-first per user, keyset-paginated.
notificationSchema.index({ userId: 1, createdAt: -1, _id: -1 });
// The unread badge.
notificationSchema.index({ userId: 1, readAt: 1 });
// A notification list is recent history, not an archive.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export default mongoose.model("Notification", notificationSchema);
