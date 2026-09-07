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
