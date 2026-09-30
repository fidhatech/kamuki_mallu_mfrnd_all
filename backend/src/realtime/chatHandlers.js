import ChatSession from "../models/ChatSession.js";
import { getSocketId } from "./presence.js";
import {
  registerSession,
  getSession as getRegistrySession,
  getSessionIdForThread,
  removeSession,
  setIdleHandle,
  isParticipant,
  findSessionsForUser,
} from "./chatRegistry.js";
import {
  prepareSession,
  createSession,
  closeSession,
  findActiveSession,
  requireThread,
  persistMessage,
  markThreadRead,
  serializeMessage,
  serializeSession,
} from "../services/chatService.js";
import { canAccess } from "../services/accessService.js";
import { startBilling, stopBilling } from "../services/sessionBillingService.js";
import { notifyChatMessage } from "../services/pushService.js";
import { AppError } from "../utils/AppError.js";
import { creatorShare } from "../services/platformPricingService.js";
import appLogger from "../utils/appLogger.js";

/** "3 minute(s) billed" — or blocks, when the admin prices chat per block of another length. */
const billedText = (session) => {
  const block = session.billingBlockSecondsSnapshot ?? 60;
  const n = session.minutesBilled;
  if (block === 60) return `${n} minute(s) billed`;
  if (block % 3600 === 0) return `${n} × ${block / 3600} hour block(s) billed`;
  if (block % 60 === 0) return `${n} × ${block / 60} minute block(s) billed`;
  return `${n} × ${block} second block(s) billed`;
};

const idleTimeoutMs = () => Number(process.env.CHAT_IDLE_TIMEOUT_MS) || 180_000;
// Test/dev override for the chat block length. Ignored in production, where the block the
// admin set (billingBlockSeconds.chat) is the only source of truth.
const chatTickMs = () =>
  (process.env.NODE_ENV !== "production" && Number(process.env.CHAT_BILLING_TICK_MS)) || undefined;

const emitError = (socket, code, message) => {
  socket.emit("chat:error", { code, message });
};

const ACCESS_MESSAGES = {
  creator_unavailable: "this creator is not available to chat right now",
  blocked: "you cannot chat with this creator",
  subscription_required: "a subscription is required to chat with this creator",
  insufficient_balance: "wallet balance cannot cover one minute of chat",
};

/** Both participants, whether or not either is currently connected. */
const emitToBoth = (io, entry, event, payload) => {
  io.to(getSocketId(entry.userId)).emit(event, payload);
  io.to(getSocketId(entry.creatorId)).emit(event, payload);
};

/** Same event, per side: the creator's copy never carries the user's price or balance. */
const emitSplit = (io, entry, event, userPayload, creatorPayload) => {
  io.to(getSocketId(entry.userId)).emit(event, userPayload);
  io.to(getSocketId(entry.creatorId)).emit(event, creatorPayload);
};

const endSession = async (io, sessionId, reason) => {
  const entry = getRegistrySession(sessionId);
  stopBilling(sessionId);
  removeSession(sessionId);

  const session = await closeSession(sessionId, reason);
  // Already ended by the other side; the first end wins and there is nothing to announce.
  if (!session) return null;

  // A system message keeps the billed minutes visible in the transcript itself, so the
  // user can see what a session cost without leaving the conversation.
  try {
    const { message } = await persistMessage({
      threadId: session.threadId,
      senderId: session.creatorId,
      type: "system",
      body: `Session ended — ${billedText(session)}`,
      sessionId: session._id,
    });
    if (entry) {
      emitToBoth(io, entry, "chat:message:new", await serializeMessage(message, entry.userId));
    }
  } catch (err) {
    appLogger.error("Failed to write chat session system message", "CHAT", err);
  }

  if (entry) {
    emitToBoth(io, entry, "chat:session:ended", {
      sessionId,
      reason,
      minutesBilled: session.minutesBilled,
      blockSeconds: session.billingBlockSecondsSnapshot ?? 60,
    });
  }

  return session;
};

/**
 * Restart the idle countdown. Without this, a user who closes the app mid-session keeps
 * paying by the minute until their wallet is empty.
 */
const touchSession = (io, sessionId) => {
  const entry = getRegistrySession(sessionId);
  if (!entry) return;
  setIdleHandle(
    sessionId,
    setTimeout(() => {
      endSession(io, sessionId, "idle_timeout").catch((err) =>
        appLogger.error("Idle timeout failed", "CHAT", err)
      );
    }, idleTimeoutMs())
  );
};

/** A refusal with a socket error code, which the REST route maps to an HTTP status. */
export class ChatSendError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * The one send path — the `chat:message:send` socket event and
 * `POST /api/chat/threads/:id/messages` (a reply typed into a notification, with no socket)
 * both come through here, so neither can skip the access check or the paid-session rule.
 * `senderSocket`, when given, gets the sender's copy of the broadcast; without one the sender's
 * live socket (if any) does. `onPersisted` runs between persisting and broadcasting — the
 * socket path acks there, because the client reconciles its optimistic row on the ack and
 * must see it before the broadcast copy.
 */
export const sendMessage = async (io, accountId, payload = {}, { senderSocket, onPersisted } = {}) => {
  const { threadId, type = "text", body, mediaId, clientMessageId } = payload;
  if (!threadId) throw new ChatSendError("invalid_payload", "threadId is required");

  const { thread, role } = await requireThread(accountId, threadId);
  const creatorId = thread.creatorId.toString();
  const userId = thread.userId.toString();

  // Checked on EVERY message, not just at session start: a block, a lapsed
  // subscription, or an empty wallet must stop the next message, not the next session.
  const verdict = await canAccess({ userId, creatorId, feature: "chat" });
  if (!verdict.allowed) throw new ChatSendError(verdict.reason, ACCESS_MESSAGES[verdict.reason]);

  // A paid chat needs a live billed session. Without this, a user could hold an entire
  // conversation between sessions and never be charged.
  let sessionId = getSessionIdForThread(thread._id);
  if (verdict.rate > 0 && !sessionId) {
    // The creator may always reply inside a session the user is paying for, but neither
    // side may talk without one.
    const active = await findActiveSession(thread._id);
    if (!active) {
      throw new ChatSendError("session_inactive", "start a chat session before sending messages");
    }
    sessionId = active._id.toString();
  }

  const { message, duplicate } = await persistMessage({
    threadId: thread._id,
    senderId: accountId,
    type,
    body,
    mediaId,
    sessionId: sessionId || undefined,
    clientMessageId,
  });
  onPersisted?.(message, duplicate);
  if (duplicate) return { message, duplicate };

  // Persist first, broadcast second: a message the sender has seen is a message that exists.
  const peerId = role === "user" ? creatorId : userId;
  if (io) {
    const serializedForSender = await serializeMessage(message, accountId);
    const serializedForPeer = await serializeMessage(message, peerId);
    if (senderSocket) senderSocket.emit("chat:message:new", serializedForSender);
    else io.to(getSocketId(accountId)).emit("chat:message:new", serializedForSender);
    io.to(getSocketId(peerId)).emit("chat:message:new", serializedForPeer);
  }
  // Pushed regardless of the peer's socket; the app drops it if that thread is on screen.
  notifyChatMessage({ recipientId: peerId, senderId: accountId, threadId: thread._id, message });

  if (sessionId && io) touchSession(io, sessionId);
  return { message, duplicate };
};

export const registerChatHandlers = (io, socket) => {
  const accountId = socket.data.user.id;

  socket.on("chat:session:start", async ({ creatorId } = {}) => {
    try {
      if (!creatorId) {
        return emitError(socket, "invalid_payload", "creatorId is required");
      }

      const { verdict, thread } = await prepareSession(accountId, creatorId);
      if (!verdict.allowed) {
        return emitError(socket, verdict.reason, ACCESS_MESSAGES[verdict.reason]);
      }

      // A free chat runs with no session and no billing machinery at all — the same rule
      // Phase 3 applies to free calls. The client can message straight away.
      if (verdict.rate === 0) {
        return socket.emit("chat:session:started", {
          sessionId: null,
          threadId: thread._id.toString(),
          ratePerMinute: 0,
          blockSeconds: verdict.blockSeconds,
          startedAt: new Date(),
          free: true,
        });
      }

      const existingId = getSessionIdForThread(thread._id);
      if (existingId) {
        const existing = getRegistrySession(existingId);
        return socket.emit("chat:session:started", {
          sessionId: existingId,
          threadId: thread._id.toString(),
          ratePerMinute: existing.ratePerMinute,
          blockSeconds: existing.blockSeconds,
          startedAt: new Date(),
          resumed: true,
        });
      }

      const session = await createSession({
        threadId: thread._id,
        userId: accountId,
        creatorId,
        ratePerMinute: verdict.rate,
        blockSeconds: verdict.blockSeconds,
      });
      const sessionId = session._id.toString();

      registerSession(sessionId, {
        threadId: thread._id,
        userId: accountId,
        creatorId,
        ratePerMinute: verdict.rate,
        blockSeconds: verdict.blockSeconds,
        earnPerBlock: creatorShare(verdict.rate, session.commissionPctSnapshot ?? 0),
      });
      const entry = getRegistrySession(sessionId);

      startBilling({
        sessionId,
        sessionType: "chat",
        payerId: accountId,
        payeeId: creatorId,
        rate: verdict.rate,
        blockSeconds: verdict.blockSeconds,
        commissionPct: session.commissionPctSnapshot ?? 0,
        tickMs: chatTickMs(),
        onTick: async ({ payerBalance }) => {
          const billed = await ChatSession.findByIdAndUpdate(
            sessionId,
            { $inc: { minutesBilled: 1 } },
            { returnDocument: "after" }
          );
          const tick = { sessionId, minutesBilled: billed.minutesBilled, blockSeconds: verdict.blockSeconds };
          emitSplit(
            io,
            entry,
            "chat:session:billing-tick",
            { ...tick, payerBalance },
            { ...tick, earnedSoFar: billed.minutesBilled * entry.earnPerBlock }
          );
        },
        onInsufficientBalance: () => endSession(io, sessionId, "insufficient_balance"),
      });

      touchSession(io, sessionId);

      const started = {
        sessionId,
        threadId: thread._id.toString(),
        blockSeconds: verdict.blockSeconds,
        startedAt: session.startedAt,
      };
      emitSplit(
        io,
        entry,
        "chat:session:started",
        { ...started, ratePerMinute: verdict.rate },
        { ...started, earnPerBlock: entry.earnPerBlock }
      );
    } catch (err) {
      appLogger.error("chat:session:start failed", "CHAT", err);
      emitError(socket, err instanceof AppError ? "invalid_payload" : "server_error", err.message);
    }
  });

  socket.on("chat:session:end", async ({ sessionId } = {}) => {
    if (!sessionId) return emitError(socket, "invalid_payload", "sessionId is required");
    if (!isParticipant(sessionId, accountId)) {
      return emitError(socket, "session_inactive", "no active session with that id");
    }
    await endSession(io, sessionId, "ended_by_participant");
  });

  socket.on("chat:message:send", async (payload = {}) => {
    try {
      await sendMessage(io, accountId, payload, {
        senderSocket: socket,
        // The ack carries the server id and timestamp so the client can reconcile the
        // optimistic row it already drew. A duplicate acks the ORIGINAL message.
        onPersisted: (message, duplicate) =>
          socket.emit("chat:message:ack", {
            clientMessageId: payload.clientMessageId ?? null,
            messageId: message._id.toString(),
            createdAt: message.createdAt,
            duplicate,
          }),
      });
    } catch (err) {
      if (err instanceof ChatSendError) return emitError(socket, err.code, err.message);
      if (err instanceof AppError) {
        const code =
          err.status === 404 ? "not_found" : err.status === 403 ? "forbidden" : "invalid_payload";
        return emitError(socket, code, err.message);
      }
      appLogger.error("chat:message:send failed", "CHAT", err);
      emitError(socket, "server_error", "could not send the message");
    }
  });

  socket.on("chat:message:read", async ({ threadId, upToMessageId } = {}) => {
    try {
      if (!threadId) return emitError(socket, "invalid_payload", "threadId is required");

      const { thread, role } = await requireThread(accountId, threadId);
      await markThreadRead(accountId, threadId, { upToMessageId });

      const peerId = role === "user" ? thread.creatorId : thread.userId;
      io.to(getSocketId(peerId)).emit("chat:message:read", {
        threadId: thread._id.toString(),
        upToMessageId: upToMessageId ?? null,
        readerId: accountId,
      });
    } catch (err) {
      const code = err instanceof AppError && err.status === 404 ? "not_found" : "invalid_payload";
      emitError(socket, code, err.message);
    }
  });

  socket.on("chat:typing", async ({ threadId, isTyping } = {}) => {
    try {
      if (!threadId) return;
      const { thread, role } = await requireThread(accountId, threadId);
      const peerId = role === "user" ? thread.creatorId : thread.userId;
      // Never persisted — a typing indicator that outlives the keystroke is a bug.
      io.to(getSocketId(peerId)).emit("chat:typing", {
        threadId: thread._id.toString(),
        userId: accountId,
        isTyping: Boolean(isTyping),
      });
    } catch {
      // A typing ping for a thread you are not in is not worth an error frame.
    }
  });

  socket.on("disconnect", async () => {
    // A stale socket dropping after the same account has reconnected ends nothing.
    if (getSocketId(accountId) && getSocketId(accountId) !== socket.id) return;
    // A dropped socket ends any session this account was paying for or being paid for.
    // Leaving it running would bill a user whose phone just lost signal.
    for (const { sessionId } of findSessionsForUser(accountId)) {
      await endSession(io, sessionId, "ended_by_participant").catch((err) =>
        appLogger.error("Failed to end chat session on disconnect", "CHAT", err)
      );
    }
  });
};

export { endSession, serializeSession };
