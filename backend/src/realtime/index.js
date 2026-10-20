import { Server } from "socket.io";
import { socketAuthMiddleware } from "./socketAuth.js";
import { markOnline, markOffline, isOnline } from "./presence.js";
import { bindDiscoveryEvents, announceCreatorsChanged, USERS_ROOM } from "./discoveryEvents.js";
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
    const { id: userId, role } = socket.data.user;
    const isCreator = role === "service_provider";
    // A reconnect registers its new socket before the old one's disconnect lands, so only a
    // creator who was genuinely offline counts as having just come online.
    const cameOnline = isCreator && !isOnline(userId);
    markOnline(userId, socket.id);
    appLogger.info(`Socket connected: user ${userId}`, "REALTIME");

    if (role === "user") socket.join(USERS_ROOM);
    if (cameOnline) announceCreatorsChanged(userId);

    registerCallHandlers(io, socket);
    registerChatHandlers(io, socket);

    socket.on("disconnect", () => {
      markOffline(userId, socket.id);
      appLogger.info(`Socket disconnected: user ${userId}`, "REALTIME");
      if (isCreator && !isOnline(userId)) announceCreatorsChanged(userId);
    });
  });

  ioInstance = io;
  bindDiscoveryEvents(io);
  return io;
};
