import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Call from "../src/models/Call.js";

beforeAll(async () => {
  await connectTestDb();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("Call", () => {
  it("requires callerId, providerId, callType, and ratePerMinuteSnapshot", async () => {
    await expect(Call.create({})).rejects.toThrow();
  });

  it("defaults status to ringing", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
    });
    expect(call.status).toBe("ringing");
  });

  it("rejects an invalid callType", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "telepathy",
        ratePerMinuteSnapshot: 10,
      })
    ).rejects.toThrow();
  });

  it("rejects an invalid status", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "audio",
        status: "vibing",
        ratePerMinuteSnapshot: 10,
      })
    ).rejects.toThrow();
  });

  it("stores startedAt and endedAt", async () => {
    const now = new Date();
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "video",
      ratePerMinuteSnapshot: 5,
      status: "ended",
      startedAt: now,
      endedAt: now,
    });
    expect(call.startedAt.getTime()).toBe(now.getTime());
    expect(call.endedAt.getTime()).toBe(now.getTime());
  });

  it("defaults minutesBilled to 0", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
    });
    expect(call.minutesBilled).toBe(0);
  });

  it("rejects an invalid endReason", async () => {
    await expect(
      Call.create({
        callerId: new mongoose.Types.ObjectId(),
        providerId: new mongoose.Types.ObjectId(),
        callType: "audio",
        ratePerMinuteSnapshot: 10,
        endReason: "because_i_said_so",
      })
    ).rejects.toThrow();
  });

  it("stores a valid endReason", async () => {
    const call = await Call.create({
      callerId: new mongoose.Types.ObjectId(),
      providerId: new mongoose.Types.ObjectId(),
      callType: "audio",
      ratePerMinuteSnapshot: 10,
      status: "ended",
      endReason: "insufficient_balance",
    });
    expect(call.endReason).toBe("insufficient_balance");
  });
});
