const onlineUsers = new Map();

export const markOnline = (userId, socketId) => {
  onlineUsers.set(userId.toString(), socketId);
};

// Only forget the user if `socketId` is still the one on record. A reconnect registers the new
// socket before the old one's disconnect fires, and that late disconnect must not mark a
// connected user offline. Called without a socketId it removes unconditionally.
export const markOffline = (userId, socketId) => {
  const id = userId.toString();
  if (socketId === undefined || onlineUsers.get(id) === socketId) onlineUsers.delete(id);
};

export const isOnline = (userId) => onlineUsers.has(userId.toString());

export const getSocketId = (userId) => onlineUsers.get(userId.toString());

// The discovery feed filters on presence, which lives in this process's memory — so it
// asks for the whole set rather than probing one id at a time.
export const getOnlineUserIds = () => [...onlineUsers.keys()];

export const clearAll = () => {
  onlineUsers.clear();
};
