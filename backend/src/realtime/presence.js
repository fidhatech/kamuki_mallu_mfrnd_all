const onlineUsers = new Map();

export const markOnline = (userId, socketId) => {
  onlineUsers.set(userId.toString(), socketId);
};

export const markOffline = (userId) => {
  onlineUsers.delete(userId.toString());
};

export const isOnline = (userId) => onlineUsers.has(userId.toString());

export const getSocketId = (userId) => onlineUsers.get(userId.toString());

// The discovery feed filters on presence, which lives in this process's memory — so it
// asks for the whole set rather than probing one id at a time.
export const getOnlineUserIds = () => [...onlineUsers.keys()];

export const clearAll = () => {
  onlineUsers.clear();
};
