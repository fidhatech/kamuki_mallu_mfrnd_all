import Notification from "../models/Notification.js";
import { AppError } from "../utils/AppError.js";
import { requireObjectId } from "../utils/objectId.js";
import { paginate, parseLimit } from "../utils/cursor.js";

// The in-app notification list. pushService.sendToUsers calls `record` for every send, and
// only the types below are kept — calls ring and chat has its own inbox.
export const INBOX_TYPES = new Set([
  "call_ended", // only a missed one: it is the only kind that carries a title
  "new_subscriber",
  "subscription_expiring",
  "withdrawal_update",
  "new_content",
  "coins_granted",
  "coins_deducted",
  "payment_update",
  "availability_off",
  "test",
]);

// Display fields live in their own columns; everything else is deep-link data.
const DISPLAY_KEYS = new Set(["title", "body", "sentAt"]);

/** Writes one row per user. A send with no title (an answered ring's clear) is not a notification. */
export const record = async (userIds, { type, data = {} }) => {
  if (!INBOX_TYPES.has(type) || !userIds.length || !data.title) return 0;
  const linkData = Object.fromEntries(
    Object.entries(data)
      .filter(([k, v]) => !DISPLAY_KEYS.has(k) && v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)])
  );
  const rows = userIds.map((userId) => ({
    userId,
    type,
    title: String(data.title).slice(0, 200),
    body: String(data.body ?? "").slice(0, 1000),
    data: linkData,
  }));
  const res = await Notification.insertMany(rows, { ordered: false });
  return res.length;
};

const serialize = (n) => ({
  id: n._id.toString(),
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data instanceof Map ? Object.fromEntries(n.data) : (n.data ?? {}),
  read: Boolean(n.readAt),
  createdAt: n.createdAt,
});

export const unreadCount = (userId) => Notification.countDocuments({ userId, readAt: null });

export const list = async (userId, { cursor, limit } = {}) => {
  const page = await paginate(Notification, { userId }, { cursor, limit: parseLimit(limit) });
  return {
    notifications: page.rows.map(serialize),
    nextCursor: page.nextCursor,
    unreadCount: await unreadCount(userId),
  };
};

/** Only the owner's own row; someone else's id answers 404 like a missing one. */
export const markRead = async (userId, id) => {
  requireObjectId(id, "id");
  const n = await Notification.findOne({ _id: id, userId });
  if (!n) throw new AppError(404, "notification not found");
  if (!n.readAt) {
    n.readAt = new Date();
    await n.save();
  }
  return { notification: serialize(n), unreadCount: await unreadCount(userId) };
};

export const markAllRead = async (userId) => {
  const res = await Notification.updateMany({ userId, readAt: null }, { readAt: new Date() });
  return { updated: res.modifiedCount, unreadCount: 0 };
};
