import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import Call from "../src/models/Call.js";
import ChatSession from "../src/models/ChatSession.js";
import {
  reconcileStaleCalls,
  reconcileStaleChatSessions,
} from "../src/services/callReconciliationService.js";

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

// Chat sessions are the same problem as calls: a crash leaves one `active` forever, which
// both shows as live to the participants and blocks its thread from starting a new one.
describe("reconcileStaleChatSessions", () => {
  const makeSession = (overrides = {}) =>
    ChatSession.create({
      threadId: new mongoose.Types.ObjectId(),
      userId: new mongoose.Types.ObjectId(),
      creatorId: new mongoose.Types.ObjectId(),
      ratePerMinuteSnapshot: 10,
      ...overrides,
    });

  it("ends sessions left active by a crash, with endReason server_restart", async () => {
    const session = await makeSession({ status: "active", minutesBilled: 4 });

    const result = await reconcileStaleChatSessions();

    expect(result).toEqual({ endedChatSessions: 1 });
    const updated = await ChatSession.findById(session._id);
    expect(updated.status).toBe("ended");
    expect(updated.endReason).toBe("server_restart");
    expect(updated.endedAt).toBeTruthy();
    // Billing stopped when the process died — nothing is owed for the gap.
    expect(updated.minutesBilled).toBe(4);
  });

  it("leaves an already-ended session alone", async () => {
    const session = await makeSession({
      status: "ended",
      endReason: "idle_timeout",
      endedAt: new Date(),
    });

    await reconcileStaleChatSessions();

    expect((await ChatSession.findById(session._id)).endReason).toBe("idle_timeout");
  });

  it("returns zero when nothing is stale", async () => {
    expect(await reconcileStaleChatSessions()).toEqual({ endedChatSessions: 0 });
  });
});
