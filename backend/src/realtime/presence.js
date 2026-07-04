const onlineUsers = new Map();

export const markOnline = (userId, socketId) => {
  onlineUsers.set(userId.toString(), socketId);
};

export const markOffline = (userId) => {
  onlineUsers.delete(userId.toString());
};

export const isOnline = (userId) => onlineUsers.has(userId.toString());

export const getSocketId = (userId) => onlineUsers.get(userId.toString());

export const clearAll = () => {
  onlineUsers.clear();
};
