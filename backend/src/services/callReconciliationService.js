import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";

export const reconcileStaleCalls = async () => {
  const now = new Date();

  const ringingResult = await Call.updateMany(
    { status: "ringing" },
    { status: "missed", endReason: "server_restart", endedAt: now }
  );

  const ongoingResult = await Call.updateMany(
    { status: "ongoing" },
    { status: "ended", endReason: "server_restart", endedAt: now }
  );

  return {
    missedRinging: ringingResult.modifiedCount,
    endedOngoing: ongoingResult.modifiedCount,
  };
};

/**
 * The same problem for chat: a billed chat session left `active` by a crash would otherwise
 * block its thread from ever starting a new one, and would show as live forever. Billing
 * already stopped when the process died, so nothing is owed for the gap.
 */
export const reconcileStaleChatSessions = async () => {
  const result = await ChatSession.updateMany(
    { status: "active" },
    { status: "ended", endReason: "server_restart", endedAt: new Date() }
  );

  return { endedChatSessions: result.modifiedCount };
};
