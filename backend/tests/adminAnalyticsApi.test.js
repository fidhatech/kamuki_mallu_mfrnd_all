import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms: jest.fn(async () => ({ providerRequestId: "sms-1" })),
  sendWhatsApp: jest.fn(async () => ({ providerRequestId: "wa-1" })),
}));
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl: jest.fn(async ({ key }) => `https://s3.test/upload/${key}`),
  getSignedDownloadUrl: jest.fn(async ({ key }) => `https://s3.test/view/${key}`),
  objectExists: jest.fn(async () => true),
  deleteObject: jest.fn(async () => true),
  isConfigured: jest.fn(() => true),
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: WalletTransaction } = await import("../src/models/WalletTransaction.js");
const { default: Call } = await import("../src/models/Call.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
const { default: ChatThread } = await import("../src/models/ChatThread.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";
let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);

let adminToken;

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
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);

describe("GET /api/admin/analytics", () => {
  it("buckets earnings by day and type over the requested range", async () => {
    const creator = await provisionUser({ phone: uniquePhone(), name: "C", role: "service_provider" });
    // provisionUser already creates the wallet row — reuse it rather than inserting a
    // duplicate, which the unique userId index on Wallet rejects.
    const wallet = await Wallet.findOne({ userId: creator._id });

    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "call_credit", amount: 40,
      balanceAfter: 40, createdAt: daysAgo(2),
    });
    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "chat_credit", amount: 10,
      balanceAfter: 50, createdAt: daysAgo(2),
    });
    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "call_credit", amount: 5,
      balanceAfter: 55, createdAt: daysAgo(20), // outside a 7d range
    });

    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=7d`));

    expect(res.status).toBe(200);
    expect(res.body.range).toBe("7d");
    expect(res.body.earnings).toHaveLength(7);
    const dayKey = daysAgo(2).toISOString().slice(0, 10);
    const row = res.body.earnings.find((r) => r.date === dayKey);
    expect(row).toMatchObject({ calls: 40, chat: 10 });
    const totalCalls = res.body.earnings.reduce((sum, r) => sum + r.calls, 0);
    expect(totalCalls).toBe(40); // the 20-day-old row must not appear in a 7d range
  });

  it("buckets calls, chat sessions, and signups by day", async () => {
    const caller = await provisionUser({ phone: uniquePhone(), name: "A", role: "user" });
    const provider = await provisionUser({ phone: uniquePhone(), name: "B", role: "service_provider" });
    await Call.create({
      callerId: caller._id, providerId: provider._id, callType: "audio",
      status: "ended", ratePerMinuteSnapshot: 5, createdAt: daysAgo(1),
    });
    const thread = await ChatThread.create({ userId: caller._id, creatorId: provider._id });
    await ChatSession.create({
      threadId: thread._id, userId: caller._id, creatorId: provider._id,
      status: "ended", ratePerMinuteSnapshot: 3, createdAt: daysAgo(1),
    });

    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=7d`));

    const row = res.body.activity.find((r) => r.date === daysAgo(1).toISOString().slice(0, 10));
    expect(row.calls).toBe(1);
    expect(row.chatSessions).toBe(1);
    // signups: the caller and provider were both created "now" (within the 7d window)
    const totalSignups = res.body.activity.reduce((sum, r) => sum + r.signups, 0);
    expect(totalSignups).toBeGreaterThanOrEqual(2);
  });

  it("zero-fills days with no activity rather than omitting them", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=30d`));
    expect(res.body.earnings).toHaveLength(30);
    expect(res.body.activity).toHaveLength(30);
    expect(res.body.earnings[0]).toMatchObject({ calls: 0, chat: 0, content: 0, subscriptions: 0 });
  });

  it("400s an unknown range", async () => {
    expect((await asAdmin(request(app).get(`${BASE}/analytics?range=vibes`))).status).toBe(400);
  });

  it("defaults to 30d with no range param", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/analytics`));
    expect(res.body.range).toBe("30d");
    expect(res.body.earnings).toHaveLength(30);
  });
});
