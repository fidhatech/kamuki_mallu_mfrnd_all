import mongoose from "mongoose";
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
  setBillingInterval,
  setStatus,
  isUserBusy,
  findCallByUser,
} from "./callRegistry.js";
import { applyTransaction } from "../services/walletService.js";
import { AppError } from "../utils/AppError.js";
import appLogger from "../utils/appLogger.js";

const RING_TIMEOUT_MS = Number(process.env.RING_TIMEOUT_MS) || 30_000;
const BILLING_TICK_MS = Number(process.env.BILLING_TICK_MS) || 60_000;

const emitError = (socket, code, message) => {
  socket.emit("call:error", { code, message });
};

const endCall = async (io, callId, entry, reason) => {
  clearTimeout(entry.timeoutHandle);
  clearInterval(entry.billingIntervalHandle);
  await Call.findByIdAndUpdate(callId, { status: "ended", endReason: reason, endedAt: new Date() });
  io.to(getSocketId(entry.callerId)).emit("call:ended", { callId, reason });
  io.to(getSocketId(entry.providerId)).emit("call:ended", { callId, reason });
  removeCall(callId);
};

const billOneMinute = async (io, callId, callerId, providerId, rate) => {
  const entry = getCall(callId);
  if (!entry || entry.status !== "ongoing") return;

  const session = await mongoose.startSession();
  let insufficientBalance = false;

  try {
    await session.withTransaction(async () => {
      await applyTransaction(callerId, "call_debit", -rate, callId, session);
      await applyTransaction(providerId, "call_credit", rate, callId, session);
    });
  } catch (err) {
    if (err instanceof AppError && err.status === 422) {
      insufficientBalance = true;
    } else {
      await session.endSession();
      appLogger.error("Billing tick failed", "BILLING", err);
      return;
    }
  }

  await session.endSession();

  if (insufficientBalance) {
    return endCall(io, callId, entry, "insufficient_balance");
  }

  const call = await Call.findByIdAndUpdate(
    callId,
    { $inc: { minutesBilled: 1 } },
    { returnDocument: "after" }
  );
  const wallet = await Wallet.findOne({ userId: callerId });

  const tickPayload = { callId, minutesBilled: call.minutesBilled, callerBalance: wallet.balance };
  io.to(getSocketId(callerId)).emit("call:billing-tick", tickPayload);
  io.to(getSocketId(providerId)).emit("call:billing-tick", tickPayload);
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
    const ratePerMinuteSnapshot = profile
      ? callType === "video"
        ? profile.pricing.videoPerMinute
        : profile.pricing.audioPerMinute
      : 0;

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
    const call = await Call.findByIdAndUpdate(
      callId,
      { status: "ongoing", startedAt: new Date() },
      { returnDocument: "after" }
    );

    io.to(getSocketId(entry.callerId)).emit("call:accepted", { callId });
    io.to(getSocketId(entry.providerId)).emit("call:accepted", { callId });

    if (call.ratePerMinuteSnapshot > 0) {
      const handle = setInterval(
        () => billOneMinute(io, callId, entry.callerId, entry.providerId, call.ratePerMinuteSnapshot),
        BILLING_TICK_MS
      );
      setBillingInterval(callId, handle);
    }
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

    await endCall(io, callId, entry, "ended_by_participant");
  });

  socket.on("disconnect", async () => {
    const found = findCallByUser(userId);
    if (!found) return;

    const { callId, entry } = found;

    if (entry.status === "ringing") {
      clearTimeout(entry.timeoutHandle);
      const isCaller = entry.callerId === userId;
      const otherUserId = isCaller ? entry.providerId : entry.callerId;
      await Call.findByIdAndUpdate(callId, { status: isCaller ? "cancelled" : "missed" });
      io.to(getSocketId(otherUserId)).emit(isCaller ? "call:cancelled" : "call:missed", { callId });
      removeCall(callId);
    } else {
      await endCall(io, callId, entry, "ended_by_participant");
    }
  });
};
