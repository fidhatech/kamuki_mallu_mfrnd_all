import { commissionFor, creatorShare } from "./platformPricingService.js";
import ChatThread from "../models/ChatThread.js";
import ChatMessage from "../models/ChatMessage.js";
import ChatSession from "../models/ChatSession.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import { canAccess, assertAccess } from "./accessService.js";
import { getViewUrl, requireUsableMedia } from "./storageService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

const MEDIA_TYPES = { image: true, video: true };

/** A thread has exactly two participants, and which side you are decides what you see. */
export const participantRole = (thread, accountId) => {
  const id = String(accountId);
  if (thread.userId.toString() === id) return "user";
  if (thread.creatorId.toString() === id) return "creator";
  return null;
};

const previewOf = (message) => {
  if (message.type === "text" || message.type === "system") {
    return (message.body ?? "").slice(0, 200);
  }
  return message.type === "image" ? "📷 Photo" : "🎥 Video";
};

export const serializeMessage = async (message, viewerId) => {
  let media = null;
  let mediaExpired = false;

  if (message.mediaId) {
    try {
      // Thread membership was checked before we got here, so the per-kind check in
      // storageService is bypassed — but its expiry check is not, and must not be.
      media = await getViewUrl(message.mediaId, { viewerId, extraCheck: () => true });
    } catch {
      // Chat attachments expire; a message whose media is gone still belongs in the
      // transcript, it just no longer carries a URL.
      mediaExpired = true;
    }
  }

  return {
    id: message._id.toString(),
    threadId: message.threadId.toString(),
    senderId: message.senderId.toString(),
    type: message.type,
    body: message.body ?? null,
    mediaId: message.mediaId ? message.mediaId.toString() : null,
    media,
    mediaExpired,
    sessionId: message.sessionId ? message.sessionId.toString() : null,
    clientMessageId: message.clientMessageId ?? null,
    readAt: message.readAt ?? null,
    createdAt: message.createdAt,
  };
};

export const serializeSession = (session, viewerId = null) => ({
  id: session._id.toString(),
  threadId: session.threadId.toString(),
  userId: session.userId.toString(),
  creatorId: session.creatorId.toString(),
  status: session.status,
  // The creator sees what they earn per block; only the user sees the price.
  ...(viewerId !== null && session.creatorId.toString() === String(viewerId)
    ? { earnPerBlock: creatorShare(session.ratePerMinuteSnapshot, session.commissionPctSnapshot ?? 0) }
    : { ratePerMinute: session.ratePerMinuteSnapshot }),
  minutesBilled: session.minutesBilled,
  blockSeconds: session.billingBlockSecondsSnapshot ?? 60,
  startedAt: session.startedAt,
  endedAt: session.endedAt ?? null,
  endReason: session.endReason ?? null,
});

const serializeThread = (thread, role, other, profile) => ({
  id: thread._id.toString(),
  userId: thread.userId.toString(),
  creatorId: thread.creatorId.toString(),
  // Whoever is on the other end, from the caller's point of view — the inbox needs a name
  // and a face, not a role.
  peer: other
    ? {
        id: other._id.toString(),
        name: other.name,
        displayName: profile?.displayName ?? other.name,
        // The creator's own curated profile photo wins when they have one; a plain user
        // (no ServiceProviderProfile at all) falls back to their account-level photo.
        profilePhotoId: profile?.profilePhotoId
          ? profile.profilePhotoId.toString()
          : other.profilePhotoId
            ? other.profilePhotoId.toString()
            : null,
      }
    : null,
  lastMessageAt: thread.lastMessageAt,
  lastMessagePreview: thread.lastMessagePreview ?? null,
  unreadCount: role === "user" ? thread.unreadForUser : thread.unreadForCreator,
  createdAt: thread.createdAt,
});

/**
 * Open the thread with a creator, or return the existing one. Only a user starts a thread:
 * a creator cannot open a conversation with someone who has not approached them.
 */
export const openThread = async (userId, { creatorId }) => {
  if (!creatorId) throw new AppError(400, "creatorId is required");
  requireObjectId(creatorId, "creatorId");

  // Reachability only. Whether the user can afford to TALK is decided when they start a
  // session — opening the thread to read history must keep working when the wallet is empty.
  await assertAccess({ userId, creatorId, feature: "content" });

  const thread = await ChatThread.findOneAndUpdate(
    { userId, creatorId },
    { $setOnInsert: { userId, creatorId, lastMessageAt: new Date() } },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
  );

  const [creator, profile] = await Promise.all([
    User.findById(creatorId),
    ServiceProviderProfile.findOne({ userId: creatorId }),
  ]);

  return serializeThread(thread, "user", creator, profile);
};

export const requireThread = async (accountId, threadId) => {
  requireObjectId(threadId, "thread id");
  const thread = await ChatThread.findById(threadId);
  if (!thread) throw new AppError(404, "thread not found");
  const role = participantRole(thread, accountId);
  // 404 rather than 403: a thread you are not in is a thread that does not exist.
  if (!role) throw new AppError(404, "thread not found");
  return { thread, role };
};

export const listThreads = async (accountId, { cursor, limit } = {}) => {
  const pageSize = parseLimit(limit);

  const page = await paginate(
    ChatThread,
    { $or: [{ userId: accountId }, { creatorId: accountId }] },
    { cursor, limit: pageSize, sortField: "lastMessageAt" }
  );

  const peerIds = page.rows.map((t) =>
    t.userId.toString() === String(accountId) ? t.creatorId : t.userId
  );
  const [peers, profiles] = await Promise.all([
    User.find({ _id: { $in: peerIds } }),
    ServiceProviderProfile.find({ userId: { $in: peerIds } }),
  ]);
  const peerById = new Map(peers.map((u) => [u._id.toString(), u]));
  const profileByUserId = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    threads: page.rows.map((thread) => {
      const role = participantRole(thread, accountId);
      const peerId = (role === "user" ? thread.creatorId : thread.userId).toString();
      return serializeThread(thread, role, peerById.get(peerId), profileByUserId.get(peerId));
    }),
    nextCursor: page.nextCursor,
  };
};

export const listMessages = async (accountId, threadId, { cursor, limit } = {}) => {
  const { thread } = await requireThread(accountId, threadId);
  const pageSize = parseLimit(limit, { fallback: 30, max: 100 });

  // Newest first — a chat screen loads the bottom of the transcript and pages backwards.
  const page = await paginate(ChatMessage, { threadId: thread._id }, { cursor, limit: pageSize });

  const messages = await Promise.all(page.rows.map((m) => serializeMessage(m, accountId)));

  return { messages, nextCursor: page.nextCursor };
};

export const markThreadRead = async (accountId, threadId, { upToMessageId } = {}) => {
  const { thread, role } = await requireThread(accountId, threadId);

  const filter = {
    threadId: thread._id,
    senderId: { $ne: accountId },
    readAt: null,
  };
  if (upToMessageId) {
    requireObjectId(upToMessageId, "upToMessageId");
    filter._id = { $lte: upToMessageId };
  }

  const now = new Date();
  await ChatMessage.updateMany(filter, { readAt: now });

  // Recount rather than zero: a "mark read up to here" must not clear messages that
  // arrived after the point the client actually saw.
  const remaining = await ChatMessage.countDocuments({
    threadId: thread._id,
    senderId: { $ne: accountId },
    readAt: null,
  });

  const updated = await ChatThread.findByIdAndUpdate(
    thread._id,
    { [role === "user" ? "unreadForUser" : "unreadForCreator"]: remaining },
    { returnDocument: "after" }
  );

  return {
    threadId: thread._id.toString(),
    unreadCount: role === "user" ? updated.unreadForUser : updated.unreadForCreator,
    readAt: now,
  };
};

export const getSession = async (accountId, sessionId) => {
  requireObjectId(sessionId, "session id");
  const session = await ChatSession.findById(sessionId);
  if (
    !session ||
    (session.userId.toString() !== String(accountId) &&
      session.creatorId.toString() !== String(accountId))
  ) {
    throw new AppError(404, "session not found");
  }
  return serializeSession(session, accountId);
};

/**
 * Persist a message and update the thread. The server persists BEFORE broadcasting: a
 * message the sender has seen is a message that exists.
 *
 * A repeated clientMessageId returns the original message rather than writing a second one,
 * which is what makes a retry over a flaky mobile connection safe.
 */
export const persistMessage = async ({
  threadId,
  senderId,
  type,
  body,
  mediaId,
  sessionId,
  clientMessageId,
}) => {
  if (type !== "text" && type !== "system" && !MEDIA_TYPES[type]) {
    throw new AppError(400, "type must be text, image or video");
  }

  if (type === "text") {
    if (typeof body !== "string" || body.trim().length === 0) {
      throw new AppError(400, "a text message needs a body");
    }
    if (body.length > 4000) throw new AppError(400, "body must be at most 4000 characters");
  }

  if (MEDIA_TYPES[type]) {
    if (!mediaId) throw new AppError(400, `a ${type} message needs a mediaId`);
    requireObjectId(mediaId, "mediaId");
    // Must be the sender's own confirmed chat attachment — which is also what gives it the
    // 24h expiry, since that is set at presign time for this kind.
    await requireUsableMedia(mediaId, senderId, "chat_attachment");
  }

  if (clientMessageId !== undefined && clientMessageId !== null) {
    if (typeof clientMessageId !== "string" || clientMessageId.length > 100) {
      throw new AppError(400, "clientMessageId must be a string of at most 100 characters");
    }
    const existing = await ChatMessage.findOne({ threadId, senderId, clientMessageId });
    if (existing) return { message: existing, duplicate: true };
  }

  let message;
  try {
    message = await ChatMessage.create({
      threadId,
      senderId,
      type,
      body: type === "text" || type === "system" ? body : undefined,
      mediaId: MEDIA_TYPES[type] ? mediaId : undefined,
      sessionId,
      clientMessageId,
    });
  } catch (err) {
    // Two retries landing at once: the index decides, and the loser reads back the winner.
    if (err?.code === 11000 && clientMessageId) {
      const existing = await ChatMessage.findOne({ threadId, senderId, clientMessageId });
      if (existing) return { message: existing, duplicate: true };
    }
    throw err;
  }

  const thread = await ChatThread.findById(threadId);
  const recipientIsUser = thread.userId.toString() !== String(senderId);

  await ChatThread.updateOne(
    { _id: threadId },
    {
      lastMessageAt: message.createdAt,
      lastMessagePreview: previewOf(message),
      ...(type === "system"
        ? {}
        : { $inc: { [recipientIsUser ? "unreadForUser" : "unreadForCreator"]: 1 } }),
    }
  );

  return { message, duplicate: false };
};

/** The chat access verdict plus the thread, for a socket handler about to start a session. */
export const prepareSession = async (userId, creatorId) => {
  const verdict = await canAccess({ userId, creatorId, feature: "chat" });
  if (!verdict.allowed) return { verdict, thread: null };

  const thread = await ChatThread.findOneAndUpdate(
    { userId, creatorId },
    { $setOnInsert: { userId, creatorId, lastMessageAt: new Date() } },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
  );

  return { verdict, thread };
};

export const createSession = async ({ threadId, userId, creatorId, ratePerMinute, blockSeconds = 60 }) =>
  ChatSession.create({
    threadId,
    userId,
    creatorId,
    ratePerMinuteSnapshot: ratePerMinute,
    billingBlockSecondsSnapshot: blockSeconds,
    commissionPctSnapshot: await commissionFor(creatorId, "chat"),
    startedAt: new Date(),
    status: "active",
  });

export const closeSession = async (sessionId, reason) =>
  ChatSession.findOneAndUpdate(
    { _id: sessionId, status: "active" },
    { status: "ended", endReason: reason, endedAt: new Date() },
    { returnDocument: "after" }
  );

/** The session currently running in this thread, if any. */
export const findActiveSession = (threadId) =>
  ChatSession.findOne({ threadId, status: "active" }).sort({ createdAt: -1 });
