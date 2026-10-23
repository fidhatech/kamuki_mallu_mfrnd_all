import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { announceCreatorsChanged } from "../realtime/discoveryEvents.js";
import { getSocketId } from "../realtime/presence.js";
import { notifyAutoOffline } from "./pushService.js";
import { serializeAvailability } from "../utils/availability.js";
import appLogger from "../utils/appLogger.js";

// A creator with a switch on is listed as online even with the app killed, because a push will
// still ring their phone. The price of that is a creator who has walked away from the phone
// keeps being listed, so callers keep ringing someone who will never answer. This is the
// correction: after MISSED_CALL_LIMIT rings in a row go unanswered — missed, declined, or
// dropped by their own phone — every switch goes off and they leave discovery until they
// turn one back on. Answering a call, or touching a switch, starts the count over.
//
// Both entry points are fire-and-forget: they never reject, so a hiccup here can't break the
// call lifecycle that reports into it.

export const MISSED_CALL_LIMIT = 3;

export const AVAILABILITY_CHANGED = "availability:changed";

/**
 * Counts one unanswered ring against the creator. `io` is the socket server, used to tell a
 * connected app it was switched off; null from a REST path that has none.
 */
export const recordUnansweredCall = async (io, creatorId) => {
  try {
    const counted = await ServiceProviderProfile.findOneAndUpdate(
      { userId: creatorId },
      { $inc: { "availability.missedCallStreak": 1 } },
      { returnDocument: "after" }
    );
    if (!counted || counted.availability.missedCallStreak < MISSED_CALL_LIMIT) return;

    // Conditional on the streak, so two rings that time out together switch off once.
    const off = await ServiceProviderProfile.findOneAndUpdate(
      { userId: creatorId, "availability.missedCallStreak": { $gte: MISSED_CALL_LIMIT } },
      {
        $set: {
          "availability.acceptingAudioCalls": false,
          "availability.acceptingVideoCalls": false,
          "availability.acceptingCalls": false,
          "availability.acceptingChats": false,
          "availability.missedCallStreak": 0,
          "availability.autoOfflineAt": new Date(),
        },
      },
      { returnDocument: "after" }
    );
    if (!off) return;

    appLogger.info(`Creator ${creatorId} switched offline after ${MISSED_CALL_LIMIT} unanswered calls`, "CALL");
    announceCreatorsChanged(creatorId);
    io?.to(getSocketId(creatorId)).emit(AVAILABILITY_CHANGED, {
      reason: "missed_calls",
      missedCalls: MISSED_CALL_LIMIT,
      availability: serializeAvailability(off.availability),
      autoOfflineAt: off.availability.autoOfflineAt,
    });
    notifyAutoOffline({ creatorId: String(creatorId), missedCalls: MISSED_CALL_LIMIT });
  } catch (err) {
    appLogger.warn(`Failed to count an unanswered call for ${creatorId}: ${err.message}`, "CALL");
  }
};

/** The creator answered: the count starts over. */
export const resetMissedCalls = async (creatorId) => {
  try {
    await ServiceProviderProfile.updateOne(
      { userId: creatorId, "availability.missedCallStreak": { $gt: 0 } },
      { $set: { "availability.missedCallStreak": 0 } }
    );
  } catch (err) {
    appLogger.warn(`Failed to reset the missed-call count for ${creatorId}: ${err.message}`, "CALL");
  }
};
