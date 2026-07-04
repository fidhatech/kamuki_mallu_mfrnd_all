import Call from "../models/Call.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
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

const RING_TIMEOUT_MS = Number(process.env.RING_TIMEOUT_MS) || 30_000;

const emitError = (socket, code, message) => {
  socket.emit("call:error", { code, message });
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

    if (!isOnline(providerId)) {
      return emitError(socket, "provider_offline", "provider is not online");
    }

    if (isUserBusy(userId) || isUserBusy(providerId)) {
      return emitError(socket, "busy", "a participant is already in a call");
    }

    const profile = await ServiceProviderProfile.findOne({ userId: providerId });
    const ratePerMinuteSnapshot = profile ? profile.ratePerMinute : 0;

    const wallet = await Wallet.findOne({ userId });
    const balance = wallet ? wallet.balance : 0;
    if (balance < ratePerMinuteSnapshot) {
      return emitError(
        socket,
        "insufficient_balance",
        "wallet balance cannot cover one minute at this rate"
      );
    }

    const caller = await User.findById(userId);

    const call = await Call.create({
      callerId: userId,
      providerId,
      callType,
      ratePerMinuteSnapshot,
    });
    const callId = call._id.toString();

    registerCall(callId, { callerId: userId, providerId });

    io.to(getSocketId(providerId)).emit("call:ring", {
      callId,
      callerId: userId,
      callerName: caller ? caller.name : "Unknown",
      callType,
    });

    const timeoutHandle = setTimeout(async () => {
      const entry = getCall(callId);
      if (!entry || entry.status !== "ringing") return;
      await Call.findByIdAndUpdate(callId, { status: "missed" });
      io.to(getSocketId(entry.callerId)).emit("call:missed", { callId });
      removeCall(callId);
    }, RING_TIMEOUT_MS);
    setTimeoutHandle(callId, timeoutHandle);

    socket.emit("call:initiated", { callId });
  });

  socket.on("call:accept", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry || entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }

    clearTimeout(entry.timeoutHandle);
    setStatus(callId, "ongoing");
    await Call.findByIdAndUpdate(callId, { status: "ongoing", startedAt: new Date() });

    io.to(getSocketId(entry.callerId)).emit("call:accepted", { callId });
    io.to(getSocketId(entry.providerId)).emit("call:accepted", { callId });
  });

  socket.on("call:reject", async ({ callId }) => {
    const entry = getCall(callId);
    if (!entry || entry.providerId !== userId) {
      return emitError(socket, "forbidden", "not the provider for this call");
    }

    clearTimeout(entry.timeoutHandle);
    await Call.findByIdAndUpdate(callId, { status: "rejected" });
    io.to(getSocketId(entry.callerId)).emit("call:rejected", { callId });
    removeCall(callId);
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

    clearTimeout(entry.timeoutHandle);
    await Call.findByIdAndUpdate(callId, { status: "ended", endedAt: new Date() });

    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;
    io.to(getSocketId(otherUserId)).emit("call:ended", { callId });
    removeCall(callId);
  });

  socket.on("disconnect", async () => {
    const found = findCallByUser(userId);
    if (!found) return;

    const { callId, entry } = found;
    clearTimeout(entry.timeoutHandle);
    const otherUserId = entry.callerId === userId ? entry.providerId : entry.callerId;

    if (entry.status === "ringing") {
      const isCaller = entry.callerId === userId;
      await Call.findByIdAndUpdate(callId, { status: isCaller ? "cancelled" : "missed" });
      io.to(getSocketId(otherUserId)).emit(isCaller ? "call:cancelled" : "call:missed", { callId });
    } else {
      await Call.findByIdAndUpdate(callId, { status: "ended", endedAt: new Date() });
      io.to(getSocketId(otherUserId)).emit("call:ended", { callId });
    }

    removeCall(callId);
  });
};
