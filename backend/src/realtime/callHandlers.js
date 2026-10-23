import Call from "../models/Call.js";
import User from "../models/User.js";
import { isOnline, getSocketId } from "./presence.js";
import {
  registerCall,
  getCall,
  removeCall,
  setTimeoutHandle,
  setStatus,
  isUserBusy,
  findCallByUser,
} from "./callRegistry.js";
import { canAccess } from "../services/accessService.js";
import { commissionFor, creatorShare } from "../services/platformPricingService.js";
import { startBilling, stopBilling } from "../services/sessionBillingService.js";
import { canWake, notifyIncomingCall, notifyCallEnded } from "../services/pushService.js";
import { recordUnansweredCall, resetMissedCalls } from "../services/missedCallService.js";

const RING_TIMEOUT_MS = Number(process.env.RING_TIMEOUT_MS) || 30_000;

const ACCESS_MESSAGES = {
  creator_unavailable: "this creator is not available for calls right now",
  blocked: "you cannot call this creator",
  subscription_required: "a subscription is required to call this creator",
  insufficient_balance: "wallet balance cannot cover one minute at this rate",
};

const emitError = (socket, code, message) => {
  socket.emit("call:error", { code, message });
};

/**
 * A ringing call just stopped ringing (answered, declined, missed, cancelled). Tell every
 * device the ring was pushed to, so a phone that never came to the foreground stops showing a
 * full-screen incoming call for a call that no longer exists.
 */
const clearRing = (callId, entry, reason) => {
  if (entry?.status === "ringing") {
    notifyCallEnded({
      callId,
      providerId: entry.providerId,
      reason,
      callerName: entry.callerName,
      callType: entry.callType,
    });
  }
};

const ringPayload = (callId, entry) => ({
  callId,
  callerId: entry.callerId,
  callerName: entry.callerName,
  callType: entry.callType,
});

const endCall = async (io, callId, entry, reason) => {
  clearRing(callId, entry, reason);
  clearTimeout(entry.timeoutHandle);
  stopBilling(callId);
  await Call.findByIdAndUpdate(callId, { status: "ended", endReason: reason, endedAt: new Date() });
  io.to(getSocketId(entry.callerId)).emit("call:ended", { callId, reason });
  io.to(getSocketId(entry.providerId)).emit("call:ended", { callId, reason });
  removeCall(callId);
};

/**
 * The creator declines a ringing call. Shared by the `call:reject` socket event and
 * `POST /api/calls/:id/reject` — the Decline button on an incoming-call notification, which
 * runs with no socket at all. Returns false if there is no such ringing call for this creator.
 */
export const rejectCall = async (io, callId, providerId) => {
  const entry = getCall(callId);
  if (!entry || entry.providerId !== String(providerId) || entry.status !== "ringing") {
    return false;
  }
  clearRing(callId, entry, "rejected");
  clearTimeout(entry.timeoutHandle);
  removeCall(callId);
  await Call.findByIdAndUpdate(callId, { status: "rejected" });
  io?.to(getSocketId(entry.callerId)).emit("call:rejected", { callId });
  // Cutting a ring counts toward going offline exactly like letting it ring out.
  recordUnansweredCall(io, entry.providerId);
  return true;
};

export const registerCallHandlers = (io, socket) => {
  const userId = socket.data.user.id;

  socket.on("call:initiate", async ({ providerId, callType }) => {
    if (!providerId || !["audio", "video"].includes(callType)) {
      return emitError(socket, "invalid_payload", "providerId and a valid callType are required");
    }
    if (providerId === userId) {
      return emitError(socket, "invalid_payload", "cannot call yourself");
    }

    const provider = await User.findById(providerId);
    if (!provider || provider.role !== "service_provider") {
      return emitError(socket, "not_found", "provider not found");
    }

    // A creator whose app is backgrounded has no live socket, but can still be woken by a
    // push — that is the whole point of registering a device. Only a creator reachable by
    // neither is offline.
    if (!isOnline(providerId) && !(await canWake(providerId))) {
      return emitError(socket, "provider_offline", "provider is not online");
    }

    if (isUserBusy(userId) || isUserBusy(providerId)) {
      return emitError(socket, "busy", "a participant is already in a call");
    }

    // Phase 5: calls run the same access check as everything else — approval, blocking, the
    // creator's own accepting-calls switch, a subscribers_only rule, and finally the wallet.
    // The verdict's reason IS the error code, so the app can render the right call to action
    // (subscribe / top up / unblock) instead of parsing a message.
    const verdict = await canAccess({ userId, creatorId: providerId, feature: callType });
    if (!verdict.allowed) {
      return emitError(socket, verdict.reason, ACCESS_MESSAGES[verdict.reason]);
    }

    const ratePerMinuteSnapshot = verdict.rate;
    const commissionPctSnapshot = await commissionFor(providerId, callType);

    const caller = await User.findById(userId);

    const call = await Call.create({
      callerId: userId,
      providerId,
      callType,
      ratePerMinuteSnapshot,
      commissionPctSnapshot,
      billingBlockSecondsSnapshot: verdict.blockSeconds,
    });
    const callId = call._id.toString();

    const callerName = caller ? caller.name : "Unknown";
    registerCall(callId, { callerId: userId, providerId, callerName, callType });

    io.to(getSocketId(providerId)).emit("call:ring", ringPayload(callId, getCall(callId)));
    // Always pushed, even to an online creator: "online" can be a backgrounded socket the OS
    // is about to kill. The app ignores a call push while it is in the foreground.
    notifyIncomingCall({ callId, providerId, callerId: userId, callerName, callType });

    const timeoutHandle = setTimeout(async () => {
      const entry = getCall(callId);
      if (!entry || entry.status !== "ringing") return;
      clearRing(callId, entry, "missed");
      removeCall(callId);
      await Call.findByIdAndUpdate(callId, { status: "missed" });
      io.to(getSocketId(entry.callerId)).emit("call:missed", { callId });
      // The creator's in-app ring screen was never told, and sat there after the caller had
      // long been shown "No answer".
      io.to(getSocketId(entry.providerId)).emit("call:missed", { callId });
      recordUnansweredCall(io, entry.providerId);
    }, RING_TIMEOUT_MS);
    setTimeoutHandle(callId, timeoutHandle);

    socket.emit("call:initiated", { callId, rate: verdict.rate, blockSeconds: verdict.blockSeconds });
  });

  socket.on("call:accept", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry) {
      // Answered from a lock screen after the caller gave up, the ring timed out, or another
      // of this creator's phones got there first.
      return emitError(socket, "call_unavailable", "this call has already ended");
    }
    if (entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }
    // A second accept — the native call screen and the in-app screen both answering, or two
    // phones — must not start a second billing loop on the same call.
    if (entry.status !== "ringing") {
      return emitError(socket, "call_unavailable", "this call has already been answered");
    }

    clearRing(callId, entry, "answered");
    clearTimeout(entry.timeoutHandle);
    setStatus(callId, "ongoing");
    resetMissedCalls(userId);
    const call = await Call.findByIdAndUpdate(
      callId,
      { status: "ongoing", startedAt: new Date() },
      { returnDocument: "after" }
    );

    // The first block is charged the moment billing starts (prepaid), so both sides learn
    // the block length here, before the first tick lands.
    // The creator sees only what they earn per block, never the price the caller pays.
    const blockSeconds = call.billingBlockSecondsSnapshot ?? 60;
    const earnPerBlock = creatorShare(call.ratePerMinuteSnapshot, call.commissionPctSnapshot ?? 0);
    io.to(getSocketId(entry.callerId)).emit("call:accepted", { callId, rate: call.ratePerMinuteSnapshot, blockSeconds });
    io.to(getSocketId(entry.providerId)).emit("call:accepted", { callId, earnPerBlock, blockSeconds });

    startBilling({
      sessionId: callId,
      sessionType: "call",
      payerId: entry.callerId,
      payeeId: entry.providerId,
      rate: call.ratePerMinuteSnapshot,
      blockSeconds: call.billingBlockSecondsSnapshot ?? 60,
      commissionPct: call.commissionPctSnapshot ?? 0,
      onTick: async ({ payerBalance }) => {
        const billed = await Call.findByIdAndUpdate(
          callId,
          { $inc: { minutesBilled: 1 } },
          { returnDocument: "after" }
        );
        const tick = { callId, minutesBilled: billed.minutesBilled, blockSeconds };
        io.to(getSocketId(entry.callerId)).emit("call:billing-tick", { ...tick, callerBalance: payerBalance });
        // No caller balance or price for the creator — only what they've earned so far.
        io.to(getSocketId(entry.providerId)).emit("call:billing-tick", {
          ...tick,
          earnedSoFar: billed.minutesBilled * earnPerBlock,
        });
      },
      onInsufficientBalance: () => endCall(io, callId, getCall(callId), "insufficient_balance"),
    });
  });

  socket.on("call:reject", async ({ callId }) => {
    if (!(await rejectCall(io, callId, userId))) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }
  });

  const relay = (eventName) => async ({ callId, payload }) => {
    const entry = getCall(callId);
    if (!entry) {
      return emitError(socket, "not_found", "call not found");
    }
    if (entry.callerId !== userId && entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not a participant of this call");
    }
    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;
    io.to(getSocketId(otherUserId)).emit(eventName, { callId, payload });
  };

  socket.on("call:offer", relay("call:offer"));
  socket.on("call:answer", relay("call:answer"));
  socket.on("call:ice-candidate", relay("call:ice-candidate"));

  socket.on("call:end", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry) {
      return emitError(socket, "not_found", "call not found");
    }
    if (entry.callerId !== userId && entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not a participant of this call");
    }

    // Hanging up before the creator answered is a cancel, not an ended call: nothing was
    // connected or billed, and the creator's phone should show it as a missed call.
    if (entry.status === "ringing") {
      clearRing(callId, entry, "cancelled");
      clearTimeout(entry.timeoutHandle);
      removeCall(callId);
      const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;
      await Call.findByIdAndUpdate(callId, { status: "cancelled" });
      io.to(getSocketId(otherUserId)).emit("call:cancelled", { callId });
      return;
    }

    await endCall(io, callId, entry, "ended_by_participant");
  });

  socket.on("disconnect", async () => {
    // A phone woken by a push opens a NEW socket while the old, backgrounded one is still
    // waiting out its ping timeout. When that stale socket finally drops, it must not tear
    // down the call the new socket is in.
    if (getSocketId(userId) && getSocketId(userId) !== socket.id) return;

    const found = findCallByUser(userId);
    if (!found) return;

    const { callId, entry } = found;

    if (entry.status === "ringing") {
      const isCaller = entry.callerId === userId;
      // The OS killing a backgrounded creator's socket mid-ring is not a decline: the push is
      // still ringing their phone, so let the ring timeout decide instead.
      if (!isCaller && (await canWake(userId))) return;
      clearRing(callId, entry, isCaller ? "cancelled" : "missed");
      clearTimeout(entry.timeoutHandle);
      const otherUserId = isCaller ? entry.providerId : entry.callerId;
      await Call.findByIdAndUpdate(callId, { status: isCaller ? "cancelled" : "missed" });
      io.to(getSocketId(otherUserId)).emit(isCaller ? "call:cancelled" : "call:missed", { callId });
      removeCall(callId);
      // The creator's own phone dropping the ring is one more call they didn't take.
      if (!isCaller) recordUnansweredCall(io, userId);
    } else {
      await endCall(io, callId, entry, "ended_by_participant");
    }
  });

  // A creator who just opened the app — typically by tapping the incoming-call push — gets the
  // ring over the socket like any foreground ring, so the app has one incoming-call path.
  const pending = findCallByUser(userId);
  if (pending && pending.entry.providerId === userId && pending.entry.status === "ringing") {
    socket.emit("call:ring", ringPayload(pending.callId, pending.entry));
  }
};
