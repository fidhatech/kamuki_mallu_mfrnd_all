import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Call from "../src/models/Call.js";
import { reconcileStaleCalls } from "../src/services/callReconciliationService.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("reconcileStaleCalls", () => {
  it("marks stale ringing calls as missed with endReason server_restart", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ringing",
    });

    const result = await reconcileStaleCalls();
    expect(result.missedRinging).toBe(1);

    const updated = await Call.findById(call._id);
    expect(updated.status).toBe("missed");
    expect(updated.endReason).toBe("server_restart");
    expect(updated.endedAt).not.toBeNull();
  });

  it("marks stale ongoing calls as ended with endReason server_restart", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "video",
      ratePerMinuteSnapshot: 10,
      status: "ongoing",
      startedAt: new Date(),
    });

    const result = await reconcileStaleCalls();
    expect(result.endedOngoing).toBe(1);

    const updated = await Call.findById(call._id);
    expect(updated.status).toBe("ended");
    expect(updated.endReason).toBe("server_restart");
  });

  it("leaves terminal-state calls untouched", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ended",
      endReason: "ended_by_participant",
      endedAt: new Date(),
    });

    await reconcileStaleCalls();

    const updated = await Call.findById(call._id);
    expect(updated.endReason).toBe("ended_by_participant");
  });

  it("returns zero counts when nothing is stale", async () => {
    const result = await reconcileStaleCalls();
    expect(result).toEqual({ missedRinging: 0, endedOngoing: 0 });
  });
});
