import Call from "../models/Call.js";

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
