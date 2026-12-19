// Live chat sessions, held in this process's memory exactly like callRegistry. Anything
// durable about a session lives in the ChatSession document; this holds only what dies with
// the process — the idle timer and the participant lookup.

const activeSessions = new Map(); // sessionId -> entry
const sessionByThread = new Map(); // threadId -> sessionId

export const registerSession = (
  sessionId,
  { threadId, userId, creatorId, ratePerMinute, blockSeconds = 60, earnPerBlock = ratePerMinute }
) => {
  activeSessions.set(sessionId, {
    threadId: threadId.toString(),
    userId: userId.toString(),
    creatorId: creatorId.toString(),
    ratePerMinute,
    blockSeconds,
    earnPerBlock,
    idleHandle: null,
  });
  sessionByThread.set(threadId.toString(), sessionId);
};

export const getSession = (sessionId) => activeSessions.get(sessionId);

export const getSessionIdForThread = (threadId) => sessionByThread.get(threadId.toString());

export const removeSession = (sessionId) => {
  const entry = activeSessions.get(sessionId);
  if (!entry) return;
  clearTimeout(entry.idleHandle);
  sessionByThread.delete(entry.threadId);
  activeSessions.delete(sessionId);
};

export const setIdleHandle = (sessionId, handle) => {
  const entry = activeSessions.get(sessionId);
  if (!entry) {
    clearTimeout(handle);
    return;
  }
  clearTimeout(entry.idleHandle);
  entry.idleHandle = handle;
};

export const isParticipant = (sessionId, accountId) => {
  const entry = activeSessions.get(sessionId);
  if (!entry) return false;
  const id = accountId.toString();
  return entry.userId === id || entry.creatorId === id;
};

export const findSessionsForUser = (accountId) => {
  const id = accountId.toString();
  const found = [];
  for (const [sessionId, entry] of activeSessions.entries()) {
    if (entry.userId === id || entry.creatorId === id) found.push({ sessionId, entry });
  }
  return found;
};

export const clearAll = () => {
  for (const entry of activeSessions.values()) clearTimeout(entry.idleHandle);
  activeSessions.clear();
  sessionByThread.clear();
};
