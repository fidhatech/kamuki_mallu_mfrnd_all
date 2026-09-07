import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms,
  sendWhatsApp,
}));

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");
const { markOnline, clearAll: clearPresence } = await import("../src/realtime/presence.js");
const { registerCall, clearAll: clearCalls } = await import("../src/realtime/callRegistry.js");
const { registerSession, clearAll: clearChatSessions } = await import(
  "../src/realtime/chatRegistry.js"
);
const { default: Call } = await import("../src/models/Call.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let userToken;

const makeCreator = () =>
  provisionUser({ phone: uniquePhone(), name: "Insights One", role: "service_provider" });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  clearPresence();
  clearCalls();
  clearChatSessions();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("GET /api/admin/creators (enriched)", () => {
  it("flags online/in-call/in-chat and reports wallet balance and earnings", async () => {
    const creator = await makeCreator();
    await applyTransaction(creator._id, "seed", 200, "test-seed");
    await applyTransaction(creator._id, "call_credit", 40, "call-1");
    await applyTransaction(creator._id, "chat_credit", 10, "chat-1");
    markOnline(creator._id.toString(), "socket-1");
    registerCall("call-x", { callerId: new mongoose.Types.ObjectId(), providerId: creator._id });

    const res = await asAdmin(request(app).get(`${BASE}/creators`));

    expect(res.status).toBe(200);
    const row = res.body.creators.find((c) => c.userId === creator._id.toString());
    expect(row).toMatchObject({
      online: true,
      inCall: true,
      inChat: false,
      walletBalance: 250,
      earningsTotal: 50,
    });
  });

  it("reports zero balance and earnings for a creator with no wallet activity", async () => {
    const creator = await makeCreator();

    const res = await asAdmin(request(app).get(`${BASE}/creators`));

    const row = res.body.creators.find((c) => c.userId === creator._id.toString());
    expect(row).toMatchObject({
      online: false,
      inCall: false,
      inChat: false,
      walletBalance: 0,
      earningsTotal: 0,
    });
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/creators`))).status).toBe(403);
  });
});

describe("GET /api/admin/creators/:id", () => {
  it("404s an id that isn't a service_provider", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (await asAdmin(request(app).get(`${BASE}/creators/${plainUser._id}`))).status
    ).toBe(404);
  });

  it("400s a malformed id", async () => {
    expect((await asAdmin(request(app).get(`${BASE}/creators/nope`))).status).toBe(400);
  });

  it("merges profile, phone, earnings and wallet balance", async () => {
    const creator = await makeCreator();
    await applyTransaction(creator._id, "seed", 300, "test-seed");
    await applyTransaction(creator._id, "call_credit", 25, "call-1");

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}`));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      userId: creator._id.toString(),
      phone: creator.phone,
      live: true,
      earnings: { balance: 325, totals: { calls: 25 } },
      liveStatus: { online: false, call: null, chat: null },
    });
    expect(res.body.pricing).toBeDefined();
    expect(res.body.access).toBeDefined();
    expect(res.body.availability).toBeDefined();
  });

  it("403s a non-admin", async () => {
    const creator = await makeCreator();
    expect(
      (await asUser(request(app).get(`${BASE}/creators/${creator._id}`))).status
    ).toBe(403);
  });

  it("does not bump the profile's updatedAt on a repeated read (write-on-read regression)", async () => {
    const creator = await makeCreator();

    // First view creates the profile row (getOrCreateProfile's insert path).
    expect((await asAdmin(request(app).get(`${BASE}/creators/${creator._id}`))).status).toBe(200);
    const firstUpdatedAt = (
      await ServiceProviderProfile.findOne({ userId: creator._id })
    ).updatedAt.getTime();

    // A second, purely-read view must not touch updatedAt — otherwise it jumps this
    // creator to the top of GET /api/admin/creators, which sorts/paginates on updatedAt.
    expect((await asAdmin(request(app).get(`${BASE}/creators/${creator._id}`))).status).toBe(200);
    const secondUpdatedAt = (
      await ServiceProviderProfile.findOne({ userId: creator._id })
    ).updatedAt.getTime();

    expect(secondUpdatedAt).toBe(firstUpdatedAt);
  });
});

describe("GET /api/admin/creators/:id/live-status", () => {
  it("reports an ongoing call in progress", async () => {
    const creator = await makeCreator();
    const caller = await provisionUser({ phone: uniquePhone(), name: "Caller", role: "user" });
    const call = await Call.create({
      callerId: caller._id,
      providerId: creator._id,
      callType: "audio",
      status: "ongoing",
      ratePerMinuteSnapshot: 10,
      minutesBilled: 2,
      startedAt: new Date(),
    });
    registerCall(call._id.toString(), { callerId: caller._id, providerId: creator._id });

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}/live-status`));

    expect(res.status).toBe(200);
    expect(res.body.online).toBe(false);
    expect(res.body.call).toMatchObject({
      callId: call._id.toString(),
      callType: "audio",
      status: "ongoing",
      minutesBilled: 2,
      ratePerMinuteSnapshot: 10,
      otherPartyId: caller._id.toString(),
    });
    expect(res.body.chat).toBeNull();
  });

  it("reports an active chat session", async () => {
    const creator = await makeCreator();
    const chatUser = await provisionUser({ phone: uniquePhone(), name: "Chatter", role: "user" });
    const threadId = new mongoose.Types.ObjectId();
    const session = await ChatSession.create({
      threadId,
      userId: chatUser._id,
      creatorId: creator._id,
      status: "active",
      ratePerMinuteSnapshot: 5,
      minutesBilled: 1,
    });
    registerSession(session._id.toString(), {
      threadId,
      userId: chatUser._id,
      creatorId: creator._id,
      ratePerMinute: 5,
    });

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}/live-status`));

    expect(res.status).toBe(200);
    expect(res.body.call).toBeNull();
    expect(res.body.chat).toMatchObject({
      sessionId: session._id.toString(),
      threadId: threadId.toString(),
      status: "active",
      minutesBilled: 1,
      ratePerMinuteSnapshot: 5,
      otherPartyId: chatUser._id.toString(),
    });
  });

  it("404s a non-creator id", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (await asAdmin(request(app).get(`${BASE}/creators/${plainUser._id}/live-status`))).status
    ).toBe(404);
  });
});
