const activeCalls = new Map();

export const registerCall = (callId, { callerId, providerId }) => {
  activeCalls.set(callId, {
    callerId: callerId.toString(),
    providerId: providerId.toString(),
    status: "ringing",
    timeoutHandle: null,
    billingIntervalHandle: null,
  });
};

export const getCall = (callId) => activeCalls.get(callId);

export const removeCall = (callId) => {
  activeCalls.delete(callId);
};

export const setTimeoutHandle = (callId, handle) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.timeoutHandle = handle;
};

export const setBillingInterval = (callId, handle) => {
  const entry = activeCalls.get(callId);
  if (entry) entry.billingIntervalHandle = handle;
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
