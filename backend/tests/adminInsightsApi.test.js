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
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: Content } = await import("../src/models/Content.js");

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

describe("GET /api/admin/creators?sort=", () => {
  it("sort=earnings ranks by earningsTotal, highest first, with no nextCursor", async () => {
    const low = await makeCreator();
    const high = await makeCreator();
    await applyTransaction(low._id, "call_credit", 10, "call-low");
    await applyTransaction(high._id, "call_credit", 500, "call-high");

    const res = await asAdmin(request(app).get(`${BASE}/creators?sort=earnings`));

    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    const ids = res.body.creators.map((c) => c.userId);
    expect(ids.indexOf(high._id.toString())).toBeLessThan(ids.indexOf(low._id.toString()));
  });

  it("sort=wallet ranks by walletBalance, highest first", async () => {
    const low = await makeCreator();
    const high = await makeCreator();
    await applyTransaction(low._id, "seed", 5, "seed-low");
    await applyTransaction(high._id, "seed", 900, "seed-high");

    const res = await asAdmin(request(app).get(`${BASE}/creators?sort=wallet`));

    const ids = res.body.creators.map((c) => c.userId);
    expect(ids.indexOf(high._id.toString())).toBeLessThan(ids.indexOf(low._id.toString()));
  });

  it("sort=earnings caps at 50 even if the platform has more creators", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/creators?sort=earnings&limit=200`));
    expect(res.status).toBe(200);
    expect(res.body.creators.length).toBeLessThanOrEqual(50);
  });

  it("sort=subscribers stays cursor-paginated and orders by the denormalised counter", async () => {
    const few = await makeCreator();
    const many = await makeCreator();
    await ServiceProviderProfile.updateOne(
      { userId: few._id },
      { "stats.subscriberCount": 1 }
    );
    await ServiceProviderProfile.updateOne(
      { userId: many._id },
      { "stats.subscriberCount": 9 }
    );

    const res = await asAdmin(request(app).get(`${BASE}/creators?sort=subscribers&limit=2`));

    expect(res.status).toBe(200);
    const ids = res.body.creators.map((c) => c.userId);
    expect(ids.indexOf(many._id.toString())).toBeLessThan(ids.indexOf(few._id.toString()));
  });

  it("rejects an unknown sort value", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/creators?sort=bogus`));
    expect(res.status).toBe(400);
  });
});

describe("GET /api/admin/creators?priceField=&minPrice=&maxPrice=", () => {
  it("filters to creators whose rate on that field falls in the range", async () => {
    const cheap = await makeCreator();
    const mid = await makeCreator();
    const pricey = await makeCreator();
    await ServiceProviderProfile.updateOne({ userId: cheap._id }, { "pricing.audioPerMinute": 2 });
    await ServiceProviderProfile.updateOne({ userId: mid._id }, { "pricing.audioPerMinute": 10 });
    await ServiceProviderProfile.updateOne({ userId: pricey._id }, { "pricing.audioPerMinute": 50 });

    const res = await asAdmin(
      request(app).get(`${BASE}/creators?priceField=audioPerMinute&minPrice=5&maxPrice=20`)
    );

    expect(res.status).toBe(200);
    const ids = res.body.creators.map((c) => c.userId);
    expect(ids).toContain(mid._id.toString());
    expect(ids).not.toContain(cheap._id.toString());
    expect(ids).not.toContain(pricey._id.toString());
  });

  it("accepts an open-ended range (minPrice only)", async () => {
    const cheap = await makeCreator();
    const pricey = await makeCreator();
    await ServiceProviderProfile.updateOne({ userId: cheap._id }, { "pricing.subscriptionWeekly": 5 });
    await ServiceProviderProfile.updateOne({ userId: pricey._id }, { "pricing.subscriptionWeekly": 100 });

    const res = await asAdmin(
      request(app).get(`${BASE}/creators?priceField=subscriptionWeekly&minPrice=50`)
    );

    const ids = res.body.creators.map((c) => c.userId);
    expect(ids).toContain(pricey._id.toString());
    expect(ids).not.toContain(cheap._id.toString());
  });

  it("works together with sort=earnings (the leaderboard path)", async () => {
    const inRange = await makeCreator();
    const outOfRange = await makeCreator();
    await ServiceProviderProfile.updateOne({ userId: inRange._id }, { "pricing.videoPerMinute": 15 });
    await ServiceProviderProfile.updateOne({ userId: outOfRange._id }, { "pricing.videoPerMinute": 1 });
    await applyTransaction(inRange._id, "call_credit", 100, "call-in-range");
    await applyTransaction(outOfRange._id, "call_credit", 100, "call-out-of-range");

    const res = await asAdmin(
      request(app).get(
        `${BASE}/creators?sort=earnings&priceField=videoPerMinute&minPrice=10&maxPrice=20`
      )
    );

    expect(res.status).toBe(200);
    const ids = res.body.creators.map((c) => c.userId);
    expect(ids).toContain(inRange._id.toString());
    expect(ids).not.toContain(outOfRange._id.toString());
  });

  it("400s minPrice/maxPrice given without priceField", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/creators?minPrice=5`));
    expect(res.status).toBe(400);
  });

  it("400s an unknown priceField", async () => {
    const res = await asAdmin(
      request(app).get(`${BASE}/creators?priceField=bogusField&minPrice=5`)
    );
    expect(res.status).toBe(400);
  });

  it("400s when minPrice is greater than maxPrice", async () => {
    const res = await asAdmin(
      request(app).get(`${BASE}/creators?priceField=audioPerMinute&minPrice=20&maxPrice=5`)
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /api/admin/users", () => {
  it("lists plain users with wallet balance and total spend, excluding creators and admins", async () => {
    const plain = await provisionUser({ phone: uniquePhone(), name: "Spender", role: "user" });
    const creator = await makeCreator();
    await applyTransaction(plain._id, "seed", 100, "seed-1");
    await applyTransaction(plain._id, "call_debit", -30, "call-1");
    await applyTransaction(plain._id, "subscription_debit", -20, "sub-1");

    const res = await asAdmin(request(app).get(`${BASE}/users`));

    expect(res.status).toBe(200);
    const row = res.body.users.find((u) => u.id === plain._id.toString());
    expect(row).toMatchObject({
      name: "Spender",
      phone: plain.phone,
      walletBalance: 50,
      totalSpentCredits: 50,
    });
    expect(res.body.users.some((u) => u.id === creator._id.toString())).toBe(false);
  });

  it("reports zero spend for a user with no debits", async () => {
    const plain = await provisionUser({ phone: uniquePhone(), name: "Idle", role: "user" });

    const res = await asAdmin(request(app).get(`${BASE}/users`));

    const row = res.body.users.find((u) => u.id === plain._id.toString());
    expect(row).toMatchObject({ walletBalance: 0, totalSpentCredits: 0 });
  });

  it("q matches name or phone, case-insensitively", async () => {
    const plain = await provisionUser({
      phone: uniquePhone(),
      name: "Priya Nair",
      role: "user",
    });

    const res = await asAdmin(request(app).get(`${BASE}/users?q=priya`));

    expect(res.body.users.map((u) => u.id)).toContain(plain._id.toString());
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/users`))).status).toBe(403);
  });
});

describe("GET /api/admin/users?sort=spend", () => {
  it("ranks users by lifetime spend, highest first, with no nextCursor", async () => {
    const low = await provisionUser({ phone: uniquePhone(), name: "Low spender", role: "user" });
    const high = await provisionUser({ phone: uniquePhone(), name: "High spender", role: "user" });
    await applyTransaction(low._id, "seed", 100, "seed-low");
    await applyTransaction(low._id, "call_debit", -10, "call-low");
    await applyTransaction(high._id, "seed", 100, "seed-high");
    await applyTransaction(high._id, "content_debit", -80, "content-high");

    const res = await asAdmin(request(app).get(`${BASE}/users?sort=spend`));

    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    const ids = res.body.users.map((u) => u.id);
    expect(ids.indexOf(high._id.toString())).toBeLessThan(ids.indexOf(low._id.toString()));
    const row = res.body.users.find((u) => u.id === high._id.toString());
    expect(row).toMatchObject({ totalSpentCredits: 80, walletBalance: 20 });
  });

  it("excludes users with no spend at all — nothing to rank", async () => {
    const idle = await provisionUser({ phone: uniquePhone(), name: "Idle", role: "user" });

    const res = await asAdmin(request(app).get(`${BASE}/users?sort=spend`));

    expect(res.body.users.some((u) => u.id === idle._id.toString())).toBe(false);
  });

  it("combines with q — only matching users are ranked", async () => {
    const match = await provisionUser({ phone: uniquePhone(), name: "Ranked Rani", role: "user" });
    const other = await provisionUser({ phone: uniquePhone(), name: "Someone Else", role: "user" });
    await applyTransaction(match._id, "seed", 50, "seed-match");
    await applyTransaction(match._id, "call_debit", -50, "call-match");
    await applyTransaction(other._id, "seed", 500, "seed-other");
    await applyTransaction(other._id, "call_debit", -500, "call-other");

    const res = await asAdmin(request(app).get(`${BASE}/users?sort=spend&q=Ranked`));

    expect(res.status).toBe(200);
    const ids = res.body.users.map((u) => u.id);
    expect(ids).toContain(match._id.toString());
    expect(ids).not.toContain(other._id.toString());
  });

  it("rejects a limit above the leaderboard max of 50", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/users?sort=spend&limit=51`));
    expect(res.status).toBe(400);
  });

  it("rejects an unknown sort value", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/users?sort=bogus`));
    expect(res.status).toBe(400);
  });

  it("minSpend/maxSpend narrow the leaderboard to that range", async () => {
    const low = await provisionUser({ phone: uniquePhone(), name: "Low", role: "user" });
    const mid = await provisionUser({ phone: uniquePhone(), name: "Mid", role: "user" });
    const high = await provisionUser({ phone: uniquePhone(), name: "High", role: "user" });
    await applyTransaction(low._id, "seed", 100, "seed-low");
    await applyTransaction(low._id, "call_debit", -5, "call-low");
    await applyTransaction(mid._id, "seed", 100, "seed-mid");
    await applyTransaction(mid._id, "call_debit", -25, "call-mid");
    await applyTransaction(high._id, "seed", 100, "seed-high");
    await applyTransaction(high._id, "call_debit", -90, "call-high");

    const res = await asAdmin(
      request(app).get(`${BASE}/users?sort=spend&minSpend=10&maxSpend=50`)
    );

    expect(res.status).toBe(200);
    const ids = res.body.users.map((u) => u.id);
    expect(ids).toContain(mid._id.toString());
    expect(ids).not.toContain(low._id.toString());
    expect(ids).not.toContain(high._id.toString());
  });

  it("400s minSpend without sort=spend", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/users?minSpend=10`));
    expect(res.status).toBe(400);
  });

  it("400s when minSpend is greater than maxSpend", async () => {
    const res = await asAdmin(
      request(app).get(`${BASE}/users?sort=spend&minSpend=50&maxSpend=10`)
    );
    expect(res.status).toBe(400);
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

describe("GET /api/admin/creators/:id/subscribers", () => {
  // Standalone mongod here (connectTestDb, not the repl-set helper), so subscriptions are
  // seeded directly rather than through subscriptionService.subscribe/renew, which run in a
  // transaction — see CLAUDE.md's replica-set gotcha. This exercises exactly the same
  // listSubscribers the mobile creator console calls; subscriptionApi.test.js (repl-set)
  // covers the real subscribe/renew flow end to end.
  it("gives an admin the same subscriber breakdown the creator sees on their own token", async () => {
    const creator = await makeCreator();
    const subscriber = await provisionUser({ phone: uniquePhone(), name: "Fan", role: "user" });
    const sub = await Subscription.create({
      userId: subscriber._id,
      creatorId: creator._id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });
    await applyTransaction(subscriber._id, "seed", 100, "test-seed");
    await applyTransaction(subscriber._id, "subscription_debit", -100, sub._id.toString());

    const res = await asAdmin(
      request(app).get(`${BASE}/creators/${creator._id}/subscribers`)
    );

    expect(res.status).toBe(200);
    const row = res.body.subscribers.find((s) => s.user.id === subscriber._id.toString());
    expect(row).toMatchObject({ timesSubscribed: 1, totalSpentCredits: 100 });
    expect(res.body.topSpenders[0]).toMatchObject({
      user: { id: subscriber._id.toString() },
      totalSpentCredits: 100,
    });
  });

  it("404s a non-creator id", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (await asAdmin(request(app).get(`${BASE}/creators/${plainUser._id}/subscribers`))).status
    ).toBe(404);
  });

  it("403s a non-admin", async () => {
    const creator = await makeCreator();
    expect(
      (await asUser(request(app).get(`${BASE}/creators/${creator._id}/subscribers`))).status
    ).toBe(403);
  });
});

describe("GET /api/admin/insights", () => {
  it("computes per-creator/per-spender averages and a content takedown rate", async () => {
    const creator = await makeCreator();
    await applyTransaction(creator._id, "call_credit", 100, "call-earn");

    const spender = await provisionUser({ phone: uniquePhone(), name: "Spender", role: "user" });
    await applyTransaction(spender._id, "seed", 50, "seed-spend");
    await applyTransaction(spender._id, "call_debit", -50, "call-spend");

    await Content.create({
      creatorId: creator._id,
      mediaIds: [new mongoose.Types.ObjectId()],
      moderationState: "approved",
    });
    await Content.create({
      creatorId: creator._id,
      mediaIds: [new mongoose.Types.ObjectId()],
      moderationState: "rejected",
    });

    const res = await asAdmin(request(app).get(`${BASE}/insights`));

    expect(res.status).toBe(200);
    expect(res.body.kpis).toMatchObject({
      avgRevenuePerLiveCreator: 100,
      avgSpendPerPayingUser: 50,
      contentTakedownRate: 0.5,
    });
  });

  it("averages call/chat minutes only over sessions that actually billed something", async () => {
    const creator = await makeCreator();
    const caller = await provisionUser({ phone: uniquePhone(), name: "Caller", role: "user" });
    await Call.create({
      callerId: caller._id,
      providerId: creator._id,
      callType: "audio",
      status: "ended",
      ratePerMinuteSnapshot: 10,
      minutesBilled: 4,
      startedAt: new Date(),
    });
    // A missed call — never billed — must not drag the average toward zero.
    await Call.create({
      callerId: caller._id,
      providerId: creator._id,
      callType: "audio",
      status: "missed",
      ratePerMinuteSnapshot: 10,
      minutesBilled: 0,
      startedAt: new Date(),
    });

    const res = await asAdmin(request(app).get(`${BASE}/insights`));

    expect(res.status).toBe(200);
    expect(res.body.kpis.avgCallMinutes).toBe(4);
  });

  it("ranks creators by earnings in the last 24h for topEarnersToday", async () => {
    const low = await makeCreator();
    const high = await makeCreator();
    await applyTransaction(low._id, "call_credit", 10, "call-low-today");
    await applyTransaction(high._id, "call_credit", 200, "call-high-today");

    const res = await asAdmin(request(app).get(`${BASE}/insights`));

    expect(res.status).toBe(200);
    const ids = res.body.topEarnersToday.map((e) => e.userId);
    expect(ids.indexOf(high._id.toString())).toBeLessThan(ids.indexOf(low._id.toString()));
    const row = res.body.topEarnersToday.find((e) => e.userId === high._id.toString());
    expect(row).toMatchObject({ earnedToday: 200 });
  });

  it("returns 24 zero-filled hourly buckets even with no activity", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/insights`));

    expect(res.status).toBe(200);
    expect(res.body.hourlyActivity).toHaveLength(24);
    expect(res.body.hourlyActivity.map((h) => h.hour)).toEqual([...Array(24).keys()]);
  });

  it("counts a call happening right now into its current UTC hour bucket", async () => {
    const creator = await makeCreator();
    const caller = await provisionUser({ phone: uniquePhone(), name: "Caller2", role: "user" });
    const now = new Date();
    await Call.create({
      callerId: caller._id,
      providerId: creator._id,
      callType: "audio",
      status: "ended",
      ratePerMinuteSnapshot: 10,
      minutesBilled: 1,
      startedAt: now,
      createdAt: now,
    });

    const res = await asAdmin(request(app).get(`${BASE}/insights`));

    const bucket = res.body.hourlyActivity.find((h) => h.hour === now.getUTCHours());
    expect(bucket.count).toBeGreaterThanOrEqual(1);
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/insights`))).status).toBe(403);
  });
});
