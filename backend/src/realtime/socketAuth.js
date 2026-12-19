import { verifyToken } from "../services/authService.js";
import { parseClientApp, tokenAllowedInApp } from "../utils/clientApp.js";

export const socketAuthMiddleware = (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("missing auth token"));
  }
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    return next(new Error("invalid or expired token"));
  }
  // Same rule as requireAuth: a member token only connects from its own app.
  const app = parseClientApp(socket.handshake.auth?.app ?? socket.handshake.headers?.["x-app"]);
  if (!tokenAllowedInApp(payload, app)) {
    return next(new Error("this account belongs to another app"));
  }
  socket.data.user = { id: payload.sub, role: payload.role };
  next();
};
