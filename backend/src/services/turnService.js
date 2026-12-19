import crypto from "node:crypto";

const DEFAULT_TTL_SECONDS = 3600;

const getTurnSecret = () => {
  if (!process.env.TURN_SECRET) {
    throw new Error("TURN_SECRET is not defined in environment variables.");
  }
  return process.env.TURN_SECRET;
};

const getTurnHost = () => process.env.TURN_HOST || "localhost";

export const generateTurnCredentials = (userId, ttlSeconds = DEFAULT_TTL_SECONDS) => {
  const secret = getTurnSecret();
  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  const username = `${expiry}:${userId}`;
  const credential = crypto.createHmac("sha1", secret).update(username).digest("base64");
  const host = getTurnHost();

  return {
    iceServers: [
      { urls: `stun:${host}:3478` },
      { urls: `turn:${host}:3478`, username, credential },
    ],
    ttl: ttlSeconds,
  };
};
