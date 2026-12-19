// Tells every connected user that the discovery list may have changed: a creator came online,
// went offline, or switched audio / video / chat on or off. The payload is only a hint — the
// app refetches its page rather than patching it, because whether that creator belongs on the
// list depends on filters only the client knows.
//
// Kept apart from realtime/index.js so services can announce a change without importing the
// socket server and, through it, the call and chat handlers.

export const USERS_ROOM = "role:user";
export const CREATORS_CHANGED = "creators:changed";

let io = null;

export const bindDiscoveryEvents = (server) => {
  io = server;
};

/** Fire-and-forget; a no-op before the socket server exists (REST-only tests). */
export const announceCreatorsChanged = (creatorId) => {
  io?.to(USERS_ROOM).emit(CREATORS_CHANGED, { creatorId: String(creatorId) });
};
