import * as firebase from "./push/providers/firebase.js";
import * as apns from "./push/providers/apns.js";
import Device, { PLATFORMS, VOIP_PLATFORM } from "../models/Device.js";
import PushLog from "../models/PushLog.js";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Subscription from "../models/Subscription.js";
import Block from "../models/Block.js";
import { AppError } from "../utils/AppError.js";
import { requireObjectId } from "../utils/objectId.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";
import * as notificationList from "./notificationService.js";

// Orchestration above the push provider, the way topupService sits above topup/providers.
//
// A push is a best-effort NUDGE, never a source of truth: every type here also reaches the
// client by socket or by the next fetch. So every trigger below is fire-and-forget — a failed
// or unconfigured push is a logged warning, never an error on the call, message, subscribe or
// publish that caused it.

const provider = firebase;
// iOS PushKit, for the one thing FCM can't do: ring an iPhone whose app is killed.
const voipProvider = apns;

export const TYPES = [
  "call",
  // The iOS PushKit leg of `call` (apns provider), logged separately.
  "call_voip",
  "call_ended",
  "chat_message",
  "new_subscriber",
  "subscription_expiring",
  "withdrawal_update",
  "new_content",
  "coins_granted",
  "coins_deducted",
  "payment_update",
  "availability_off",
  "test",
];

// ── Devices ─────────────────────────────────────────────────────────────

/** Idempotent on token. A token already on another account MOVES to this one. */
export const registerDevice = async (userId, { token, platform } = {}) => {
  if (typeof token !== "string" || !token.trim() || token.length > 4096) {
    throw new AppError(400, "token is required");
  }
  if (!PLATFORMS.includes(platform)) {
    throw new AppError(400, `platform must be one of: ${PLATFORMS.join(", ")}`);
  }

  const device = await Device.findOneAndUpdate(
    { token: token.trim() },
    { userId, platform, lastSeenAt: new Date() },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  return serializeDevice(device);
};

/**
 * Only the owner may remove a token. Answers the same either way, so a caller can't probe
 * whether some token exists on someone else's account.
 */
export const unregisterDevice = async (userId, token) => {
  if (typeof token !== "string" || !token) throw new AppError(400, "token is required");
  await Device.deleteOne({ token, userId });
};

/**
 * Which of these accounts a push can plausibly reach — canWake for many at once. Discovery
 * uses it to keep listing a creator whose app is killed but whose phone will still ring.
 */
export const wakeableUserIds = async (userIds) => {
  if (!userIds.length) return [];
  const platforms = [];
  if (provider.isConfigured()) platforms.push(...PLATFORMS.filter((p) => p !== VOIP_PLATFORM));
  if (voipProvider.isConfigured()) platforms.push(VOIP_PLATFORM);
  if (!platforms.length) return [];
  const ids = await Device.distinct("userId", { userId: { $in: userIds }, platform: { $in: platforms } });
  return ids.map(String);
};

/** Can a push plausibly reach this account? Used to ring a creator whose socket is gone. */
export const canWake = async (userId) => {
  if (provider.isConfigured() && (await Device.exists({ userId, platform: { $ne: VOIP_PLATFORM } }))) {
    return true;
  }
  return voipProvider.isConfigured() && Boolean(await Device.exists({ userId, platform: VOIP_PLATFORM }));
};

// ── Sending ─────────────────────────────────────────────────────────────

const writeLog = (row) =>
  PushLog.create(row).catch((err) =>
    appLogger.warn(`Failed to write push log: ${err.message}`, "PUSH")
  );

/**
 * Send one message to every device of every given user, pruning tokens FCM reports dead.
 * Resolves with a summary; rejects only on an unexpected error (the notify* wrappers below
 * swallow that).
 */
export const sendToUsers = async (userIds, { type, data = {}, priority, ttlMs, collapseKey }) => {
  const ids = [...new Set(userIds.map(String))];
  const logBase = {
    type,
    userId: ids.length === 1 ? ids[0] : undefined,
    recipientCount: ids.length,
  };

  // The in-app list is the record, so it is written whether or not a push can go out. A failed
  // write is logged and never stops the push.
  await notificationList
    .record(ids, { type, data })
    .catch((err) => appLogger.warn(`Failed to record notification: ${err.message}`, "PUSH"));

  if (!provider.isConfigured()) {
    // Not logged per send: the admin status already says push is off, and a row per chat
    // message would be pure noise. send() logs the one-time "push is disabled" warning.
    await provider.send({ tokens: [], data: {} });
    return { outcome: "unconfigured", tokenCount: 0 };
  }

  // PushKit tokens are APNs tokens: FCM would reject them and get them pruned.
  const devices = await Device.find({ userId: { $in: ids }, platform: { $ne: VOIP_PLATFORM } })
    .select("token")
    .lean();
  const tokens = devices.map((d) => d.token);
  if (!tokens.length) {
    await writeLog({ ...logBase, outcome: "no_devices" });
    return { outcome: "no_devices", tokenCount: 0 };
  }

  try {
    const res = await provider.send({
      tokens,
      data: { type, ...data, sentAt: Date.now() },
      priority,
      ttlMs,
      collapseKey,
    });

    let prunedCount = 0;
    if (res.invalidTokens.length) {
      prunedCount = (await Device.deleteMany({ token: { $in: res.invalidTokens } })).deletedCount;
    }

    const summary = {
      outcome: "sent",
      tokenCount: tokens.length,
      successCount: res.successCount,
      failureCount: res.failureCount,
      prunedCount,
    };
    await writeLog({ ...logBase, ...summary });
    return summary;
  } catch (err) {
    await writeLog({ ...logBase, outcome: "error", tokenCount: tokens.length, error: err.message });
    throw err;
  }
};

/**
 * The iOS PushKit leg of an incoming call: one VoIP push to each of the user's iPhones, which
 * the app's AppDelegate hands straight to CallKit — the only way to ring a killed iOS app.
 * Logged as its own `call_voip` row so the admin log shows which leg reached the phone.
 */
export const sendVoipToUser = async (userId, { data, ttlMs }) => {
  const logBase = { type: "call_voip", userId: String(userId), recipientCount: 1 };
  if (!voipProvider.isConfigured()) return { outcome: "unconfigured", tokenCount: 0 };

  const devices = await Device.find({ userId, platform: VOIP_PLATFORM }).select("token").lean();
  const tokens = devices.map((d) => d.token);
  // Most accounts have no iPhone: not worth a log row per call.
  if (!tokens.length) return { outcome: "no_devices", tokenCount: 0 };

  try {
    const res = await voipProvider.send({ tokens, data: { ...data, sentAt: Date.now() }, ttlMs });
    let prunedCount = 0;
    if (res.invalidTokens.length) {
      prunedCount = (await Device.deleteMany({ token: { $in: res.invalidTokens } })).deletedCount;
    }
    const summary = {
      outcome: "sent",
      tokenCount: tokens.length,
      successCount: res.successCount,
      failureCount: res.failureCount,
      prunedCount,
    };
    await writeLog({ ...logBase, ...summary });
    return summary;
  } catch (err) {
    await writeLog({ ...logBase, outcome: "error", tokenCount: tokens.length, error: err.message });
    throw err;
  }
};

/**
 * CallKit identifies a call by UUID and a Mongo ObjectId is not one: the 24-hex id zero-padded
 * to 32 hex digits. Must match CallKitUi.callKitId in the app, which derives the same id for
 * the same call from the FCM push and the socket ring, so all three de-duplicate.
 */
export const callKitUuid = (callId) => {
  const hex = String(callId).toLowerCase().padEnd(32, "0");
  if (!/^[0-9a-f]{32}$/.test(hex)) return String(callId);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/**
 * Fire-and-forget. The returned promise never rejects, so no caller can be broken by it. Runs
 * even with push unconfigured: the in-app notification list is still written (sendToUsers).
 */
const dispatch = (label, fn) =>
  Promise.resolve()
    .then(() => fn())
    .catch((err) => {
      appLogger.warn(`Push '${label}' failed: ${err.message}`, "PUSH");
      return null;
    });

const displayName = async (userId) => {
  const [user, profile] = await Promise.all([
    User.findById(userId).select("name").lean(),
    ServiceProviderProfile.findOne({ userId }).select("displayName").lean(),
  ]);
  return profile?.displayName || user?.name || "Someone";
};

const RING_TTL_MS = () => Number(process.env.RING_TIMEOUT_MS) || 30_000;

// ── Triggers ────────────────────────────────────────────────────────────

/**
 * Incoming call. High priority with a TTL equal to the ring timeout — a ring delivered after
 * the call was already marked missed would be worse than none.
 */
export const notifyIncomingCall = ({ callId, providerId, callerId, callerName, callType }) => {
  const expiresAt = Date.now() + RING_TTL_MS();
  return Promise.all([
    dispatch("call", () =>
      sendToUsers([providerId], {
        type: "call",
        priority: "high",
        ttlMs: RING_TTL_MS(),
        data: {
          callId,
          callerId,
          callerName,
          callType,
          expiresAt,
          title: callType === "video" ? "Incoming video call" : "Incoming audio call",
          body: callerName,
        },
      })
    ),
    // Independent of FCM: an iPhone can be rung by PushKit with Firebase unconfigured.
    sendVoipToUser(providerId, {
      ttlMs: RING_TTL_MS(),
      data: {
        type: "call",
        id: callKitUuid(callId),
        callId: String(callId),
        callerName: callerName || "Someone",
        callType,
        expiresAt,
      },
    }).catch((err) => {
      appLogger.warn(`Push 'call_voip' failed: ${err.message}`, "PUSH");
      return null;
    }),
  ]).then(([fcm]) => fcm);
};

const MISSED_REASONS = new Set(["missed", "cancelled"]);

/**
 * Clears a ringing notification on a phone that never came to the foreground. A ring that ended
 * unanswered (missed, or the caller gave up) also carries a title/body, which the app shows as a
 * "missed call" notification; one answered or declined — on this phone or another — does not.
 */
export const notifyCallEnded = ({ callId, providerId, reason, callerName, callType }) =>
  dispatch("call_ended", () =>
    sendToUsers([providerId], {
      type: "call_ended",
      priority: "high",
      ttlMs: 60_000,
      data: {
        callId,
        reason,
        ...(callType ? { callType } : {}),
        ...(MISSED_REASONS.has(reason) && callerName
          ? {
              title: callType === "video" ? "Missed video call" : "Missed call",
              body: callerName,
            }
          : {}),
      },
    })
  );

/**
 * The creator let too many calls in a row go unanswered and was switched offline
 * (missedCallService). Lands in their notification list too, so a phone that was away from
 * them still says why they stopped getting calls.
 */
export const notifyAutoOffline = ({ creatorId, missedCalls }) =>
  dispatch("availability_off", () =>
    sendToUsers([creatorId], {
      type: "availability_off",
      priority: "high",
      data: {
        missedCalls: String(missedCalls),
        title: "You're offline now",
        body: `You missed ${missedCalls} calls in a row, so calls and chat were switched off. Turn them back on when you're ready.`,
      },
    })
  );

const previewFor = (message) => {
  if (message.type === "image") return "📷 Photo";
  if (message.type === "video") return "🎥 Video";
  if (message.type === "audio") return "🎤 Voice message";
  const body = String(message.body ?? "");
  return body.length > 120 ? `${body.slice(0, 117)}…` : body;
};

export const notifyChatMessage = ({ recipientId, senderId, threadId, message }) =>
  dispatch("chat_message", async () => {
    const senderName = await displayName(senderId);
    return sendToUsers([recipientId], {
      type: "chat_message",
      priority: "high",
      // One tray entry per thread: the next message replaces it rather than stacking.
      collapseKey: `chat_${threadId}`,
      data: {
        threadId: String(threadId),
        messageId: String(message._id),
        senderId: String(senderId),
        senderName,
        title: senderName,
        body: previewFor(message),
      },
    });
  });

export const notifyNewSubscriber = ({ creatorId, userId, subscriptionId }) =>
  dispatch("new_subscriber", async () => {
    const name = await displayName(userId);
    return sendToUsers([creatorId], {
      type: "new_subscriber",
      priority: "normal",
      data: {
        subscriptionId: String(subscriptionId),
        userId: String(userId),
        title: "New subscriber",
        body: `${name} just subscribed to you`,
      },
    });
  });

export const notifySubscriptionExpiring = ({ userId, creatorId, subscriptionId, expiresAt }) =>
  dispatch("subscription_expiring", async () => {
    const name = await displayName(creatorId);
    return sendToUsers([userId], {
      type: "subscription_expiring",
      priority: "normal",
      data: {
        subscriptionId: String(subscriptionId),
        creatorId: String(creatorId),
        expiresAt: new Date(expiresAt).toISOString(),
        title: "Subscription ending soon",
        body: `Your subscription to ${name} ends within a day. Renew to keep access.`,
      },
    });
  });

const WITHDRAWAL_COPY = {
  paid: (c) => ({ title: "Withdrawal paid", body: `${c} credits have been paid out to you.` }),
  rejected: (c, reason) => ({
    title: "Withdrawal rejected",
    body: `Your withdrawal of ${c} credits was rejected${reason ? `: ${reason}` : ""}. The credits are back in your wallet.`,
  }),
  failed: (c) => ({
    title: "Withdrawal failed",
    body: `Your withdrawal of ${c} credits could not be completed. The credits are back in your wallet.`,
  }),
};

/**
 * Hook for payoutService: call with the WithdrawalRequest after it reaches a terminal status.
 * Non-terminal statuses are ignored, so it is safe to call after any transition.
 */
export const notifyWithdrawalUpdate = (request) =>
  dispatch("withdrawal_update", () => {
    const copy = WITHDRAWAL_COPY[request?.status];
    if (!copy) return null;
    return sendToUsers([request.userId], {
      type: "withdrawal_update",
      priority: "normal",
      data: {
        withdrawalId: String(request._id),
        status: request.status,
        credits: request.credits,
        ...copy(request.credits, request.rejectionReason),
      },
    });
  });

const FANOUT_BATCH = firebase.MULTICAST_LIMIT;

/**
 * New post → every active subscriber, minus anyone on either side of a block. Keyset-walks the
 * subscriber list in FCM-sized batches so a creator with 50k subscribers never loads them all.
 * Callers must not await this: the publish request returns as soon as the post exists.
 */
export const notifyNewContent = ({ creatorId, contentId }) =>
  dispatch("new_content", async () => {
    const profile = await ServiceProviderProfile.findOne({ userId: creatorId })
      .select("displayName verification.state")
      .lean();
    // A suspended creator's posts are hidden everywhere; announcing one would leak it.
    if (profile?.verification?.state === "rejected") return null;
    const name = profile?.displayName || (await displayName(creatorId));

    const blocks = await Block.find({ $or: [{ blockerId: creatorId }, { blockedId: creatorId }] })
      .select("blockerId blockedId")
      .lean();
    const excluded = new Set(
      blocks.map((b) => (String(b.blockerId) === String(creatorId) ? b.blockedId : b.blockerId).toString())
    );

    let lastId = null;
    let recipients = 0;
    for (;;) {
      const subs = await Subscription.find({
        creatorId,
        status: { $in: ["active", "cancelled"] },
        expiresAt: { $gt: new Date() },
        ...(lastId && { _id: { $gt: lastId } }),
      })
        .sort({ _id: 1 })
        .limit(FANOUT_BATCH)
        .select("userId")
        .lean();
      if (!subs.length) break;
      lastId = subs[subs.length - 1]._id;

      const userIds = subs.map((s) => s.userId.toString()).filter((id) => !excluded.has(id));
      if (userIds.length) {
        recipients += userIds.length;
        await sendToUsers(userIds, {
          type: "new_content",
          priority: "normal",
          collapseKey: `content_${creatorId}`,
          data: {
            contentId: String(contentId),
            creatorId: String(creatorId),
            title: name,
            body: `${name} posted something new`,
          },
        });
      }
      if (subs.length < FANOUT_BATCH) break;
    }
    return { recipients };
  });

// ── Admin ───────────────────────────────────────────────────────────────

const serializeDevice = (d) => ({
  id: d._id.toString(),
  userId: d.userId.toString(),
  platform: d.platform,
  // Enough to tell two devices apart in a list, never enough to push to one.
  tokenPreview: `${d.token.slice(0, 8)}…${d.token.slice(-6)}`,
  lastSeenAt: d.lastSeenAt,
  createdAt: d.createdAt,
});

export const getStatus = async () => {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [byPlatform, usersWithDevices, byOutcome, byType] = await Promise.all([
    Device.aggregate([{ $group: { _id: "$platform", count: { $sum: 1 } } }]),
    Device.distinct("userId").then((ids) => ids.length),
    PushLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: "$outcome",
          sends: { $sum: 1 },
          delivered: { $sum: "$successCount" },
          failed: { $sum: "$failureCount" },
          pruned: { $sum: "$prunedCount" },
        },
      },
    ]),
    PushLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: "$type", sends: { $sum: 1 }, delivered: { $sum: "$successCount" } } },
      { $sort: { sends: -1 } },
    ]),
  ]);

  return {
    configured: provider.isConfigured(),
    provider: provider.name,
    projectId: provider.projectId(),
    devices: {
      total: byPlatform.reduce((n, p) => n + p.count, 0),
      usersWithDevices,
      byPlatform: Object.fromEntries(byPlatform.map((p) => [p._id, p.count])),
    },
    last7Days: {
      byOutcome: Object.fromEntries(
        byOutcome.map((o) => [o._id, { sends: o.sends, delivered: o.delivered, failed: o.failed, pruned: o.pruned }])
      ),
      byType: byType.map((t) => ({ type: t._id, sends: t.sends, delivered: t.delivered })),
    },
  };
};

export const listLog = async ({ cursor, limit, type, userId } = {}) => {
  const filter = {};
  if (type !== undefined) {
    if (!TYPES.includes(type)) throw new AppError(400, `type must be one of: ${TYPES.join(", ")}`);
    filter.type = type;
  }
  if (userId !== undefined) filter.userId = requireObjectId(userId, "userId");

  const page = await paginate(PushLog, filter, { cursor, limit: parseLimit(limit) });
  const users = await User.find({ _id: { $in: page.rows.map((r) => r.userId).filter(Boolean) } })
    .select("name phone role")
    .lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    entries: page.rows.map((r) => {
      const u = r.userId ? byId.get(r.userId.toString()) : null;
      return {
        id: r._id.toString(),
        type: r.type,
        outcome: r.outcome,
        user: u ? { id: u._id.toString(), name: u.name, phone: u.phone, role: u.role } : null,
        recipientCount: r.recipientCount,
        tokenCount: r.tokenCount,
        successCount: r.successCount,
        failureCount: r.failureCount,
        prunedCount: r.prunedCount,
        error: r.error ?? null,
        createdAt: r.createdAt,
      };
    }),
    nextCursor: page.nextCursor,
  };
};

export const listDevicesForUser = async (userId) => {
  requireObjectId(userId, "user id");
  const devices = await Device.find({ userId }).sort({ lastSeenAt: -1 });
  return { devices: devices.map(serializeDevice) };
};

export const adminDeleteDevice = async (deviceId) => {
  requireObjectId(deviceId, "device id");
  const res = await Device.deleteOne({ _id: deviceId });
  if (!res.deletedCount) throw new AppError(404, "device not found");
};

/** Awaited, unlike the triggers: the admin is asking precisely whether it worked. */
export const sendTest = async (userId, { title, body } = {}) => {
  requireObjectId(userId, "userId");
  if (!(await User.exists({ _id: userId }))) throw new AppError(404, "user not found");
  const clean = (v, fallback, max) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : fallback;

  try {
    return await sendToUsers([userId], {
      type: "test",
      priority: "high",
      data: {
        title: clean(title, "Test notification", 80),
        body: clean(body, "Push notifications are working on this device.", 240),
      },
    });
  } catch (err) {
    throw new AppError(502, `push provider rejected the send: ${err.message}`);
  }
};

const RUPEES = (minor) => `₹${(Number(minor) / 100).toFixed(Number(minor) % 100 ? 2 : 0)}`;

/**
 * A coin top-up settled (or an admin refunded one). Payment outcomes arrive by webhook,
 * possibly after the person left the checkout, so this is how they learn the coins landed.
 */
export const notifyPayment = ({ userId, orderId, credits, amountMinor, refunded = false }) =>
  dispatch("payment_update", () =>
    sendToUsers([userId], {
      type: "payment_update",
      priority: "normal",
      data: {
        orderId: String(orderId),
        status: refunded ? "refunded" : "paid",
        credits: String(credits),
        title: refunded ? "Payment refunded" : `${credits} coins added`,
        body: refunded
          ? `Your payment of ${RUPEES(amountMinor)} was refunded and ${credits} coins were removed from your wallet.`
          : `Your payment of ${RUPEES(amountMinor)} was successful.`,
      },
    })
  );

/**
 * Coins an admin gave (or took back), to every account in `userIds` — one grant's batch at a
 * time, so a platform-wide grant fans out in FCM-sized pieces. Fire-and-forget like the rest.
 */
export const notifyCoinsChanged = ({ userIds, amount, message, deducted = false }) =>
  dispatch(deducted ? "coins_deducted" : "coins_granted", () => {
    if (!userIds?.length) return null;
    const type = deducted ? "coins_deducted" : "coins_granted";
    return sendToUsers(userIds, {
      type,
      priority: "normal",
      data: {
        amount: String(amount),
        title: deducted ? `${amount} coins removed` : `You got ${amount} free coins`,
        body: message || (deducted ? "An admin adjusted your wallet." : "They're in your wallet — enjoy."),
      },
    });
  });
