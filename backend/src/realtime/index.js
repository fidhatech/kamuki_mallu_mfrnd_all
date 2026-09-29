import { Server } from "socket.io";
import { socketAuthMiddleware } from "./socketAuth.js";
import { markOnline, markOffline } from "./presence.js";
import { registerCallHandlers } from "./callHandlers.js";
import { registerChatHandlers } from "./chatHandlers.js";
import appLogger from "../utils/appLogger.js";

let ioInstance = null;

/** The live Socket.IO server, for REST paths that must broadcast (null in REST-only tests). */
export const getIo = () => ioInstance;

export const initRealtime = (httpServer) => {
  const io = new Server(httpServer, {
    cors: { origin: "*" },
  });

  io.use(socketAuthMiddleware);

  io.on("connection", (socket) => {
    const userId = socket.data.user.id;
    markOnline(userId, socket.id);
    appLogger.info(`Socket connected: user ${userId}`, "REALTIME");

    registerCallHandlers(io, socket);
    registerChatHandlers(io, socket);

    socket.on("disconnect", () => {
      markOffline(userId, socket.id);
      appLogger.info(`Socket disconnected: user ${userId}`, "REALTIME");
    });
  });

  ioInstance = io;
  return io;
};
