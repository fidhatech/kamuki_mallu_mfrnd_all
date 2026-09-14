import { verifyToken } from "../services/authService.js";

export const socketAuthMiddleware = (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("missing auth token"));
  }
  try {
    const payload = verifyToken(token);
    socket.data.user = { id: payload.sub, role: payload.role };
    next();
  } catch {
    next(new Error("invalid or expired token"));
  }
};
