import { announceCreatorsChanged } from "./discoveryEvents.js";

const activeCalls = new Map();

export const registerCall = (callId, { callerId, providerId, callerName, callType }) => {
  activeCalls.set(callId, {
    callerId: callerId.toString(),
    providerId: providerId.toString(),
    // Kept so a ring can be re-delivered to a creator whose app connects mid-ring.
    callerName,
    callType,
    status: "ringing",
    timeoutHandle: null,
  });
  // The creator is busy now — discovery shows that on their card, so lists refresh.
  announceCreatorsChanged(providerId);
};

export const getCall = (callId) => activeCalls.get(callId);

export const removeCall = (callId) => {
  const entry = activeCalls.get(callId);
  activeCalls.delete(callId);
  // Free again, unless they're somehow on another call too.
  if (entry && !isUserBusy(entry.providerId)) announceCreatorsChanged(entry.providerId);
};

export const setTimeoutHandle = (callId, handle) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.timeoutHandle = handle;
};

export const setStatus = (callId, status) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.status = status;
};

export const isUserBusy = (userId) => {
  const id = userId.toString();
  for (const entry of activeCalls.values()) {
    if (entry.callerId === id || entry.providerId === id) return true;
  }
  return false;
};

export const findCallByUser = (userId) => {
  const id = userId.toString();
  for (const [callId, entry] of activeCalls.entries()) {
    if (entry.callerId === id || entry.providerId === id) {
      return { callId, entry };
    }
  }
  return undefined;
};

export const clearAll = () => {
  activeCalls.clear();
};
