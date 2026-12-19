import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import http from "node:http";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

// The whole push provider is mocked at the module boundary: these tests are about device
// registration, pruning, the trigger points and failure isolation — not about FCM.
const isConfigured = jest.fn(() => true);
const okSend = async ({ tokens }) => ({
  skipped: false,
  successCount: tokens.length,
  failureCount: 0,
  invalidTokens: [],
});
const send = jest.fn(okSend);
jest.unstable_mockModule("../src/services/push/providers/firebase.js", () => ({
  name: "firebase",
  MULTICAST_LIMIT: 500,
  isConfigured,
  projectId: () => "fidha-test",
  send,
}));

// iOS PushKit, likewise mocked: no test reaches APNs.
const voipConfigured = jest.fn(() => true);
const voipSend = jest.fn(okSend);
jest.unstable_mockModule("../src/services/push/providers/apns.js", () => ({
  name: "apns",
  isConfigured: voipConfigured,
  send: voipSend,
}));

const { createApp } = await import("../src/app.js");
const { initRealtime } = await import("../src/realtime/index.js");
const { clearAll: clearPresence } = await import("../src/realtime/presence.js");
const { clearAll: clearCalls } = await import("../src/realtime/callRegistry.js");
const { default: Device } = await import("../src/models/Device.js");
const { default: PushLog } = await import("../src/models/PushLog.js");
const { default: Notification } = await import("../src/models/Notification.js");
const { default: User } = await import("../src/models/User.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: Block } = await import("../src/models/Block.js");
const { default: Call } = await import("../src/models/Call.js");
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");
const pushService = await import("../src/services/pushService.js");
const { notifyExpiringSubscriptions, renewSubscription } = await import(
  "../src/services/subscriptionService.js"
);

const app = createApp();

let phoneSeq = 0;
const uniquePhone = () => `+9193${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const makeAccount = async (role, profile = {}) => {
  const account = await provisionUser({ phone: uniquePhone(), name: role, role });
  if (role === "service_provider") {
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: account._id },
      {
        "verification.state": "approved",
        displayName: "Aria",
        // Free unless a test prices it: an unpriced feature is unavailable.
        "pricing.audioPerMinute": 0,
        "pricing.videoPerMinute": 0,
        "pricing.chatPerMinute": 0,
        "pricing.subscriptionWeekly": 0,
        ...profile,
      },
      { upsert: true }
    );
  }
  return { id: account._id.toString(), token: signToken({ id: account._id, role }) };
};

const auth = (req, token) => req.set("Authorization", `Bearer ${token}`);

/** Triggers are fire-and-forget, so wait for the provider to see a send of this type. */
const sendsOf = (type) => send.mock.calls.map(([m]) => m).filter((m) => m.data?.type === type);
const waitForSend = async (type, count = 1) => {
  const deadline = Date.now() + 3000;
  while (sendsOf(type).length < count) {
    if (Date.now() > deadline) throw new Error(`no '${type}' push after 3s`);
    await new Promise((r) => setTimeout(r, 20));
  }
  return sendsOf(type);
};
const settle = () => new Promise((r) => setTimeout(r, 150));

beforeAll(async () => {
  await connectTestReplSet();
  await Device.syncIndexes();
  await Subscription.syncIndexes();
});

beforeEach(() => {
  send.mockReset();
  send.mockImplementation(okSend);
  isConfigured.mockReturnValue(true);
  voipSend.mockReset();
  voipSend.mockImplementation(okSend);
  voipConfigured.mockReturnValue(true);
});

afterEach(async () => {
  await settle();
  await clearTestReplSet();
  clearPresence();
  clearCalls();
});

afterAll(async () => {
  await closeTestReplSet();
});

// ── Device registration ────────────────────────────────────────────────

describe("POST /api/devices", () => {
  it("requires auth, a token and a known platform", async () => {
    const u = await makeAccount("user");
    await request(app).post("/api/devices").send({ token: "t", platform: "android" }).expect(401);
    await auth(request(app).post("/api/devices"), u.token).send({ platform: "android" }).expect(400);
    await auth(request(app).post("/api/devices"), u.token)
      .send({ token: "t", platform: "windows" })
      .expect(400);
  });

  it("is idempotent on token and never returns the raw token", async () => {
    const u = await makeAccount("user");
    const token = "fcm-token-abcdefghijklmnop";
    const first = await auth(request(app).post("/api/devices"), u.token)
      .send({ token, platform: "android" })
      .expect(200);
    await auth(request(app).post("/api/devices"), u.token).send({ token, platform: "android" }).expect(200);

    expect(await Device.countDocuments({ token })).toBe(1);
    expect(JSON.stringify(first.body)).not.toContain(token);
    expect(first.body).toMatchObject({ userId: u.id, platform: "android" });
  });

  it("moves a token to the account that registers it last (shared phone)", async () => {
    const a = await makeAccount("user");
    const b = await makeAccount("user");
    await auth(request(app).post("/api/devices"), a.token).send({ token: "shared", platform: "android" });
    await auth(request(app).post("/api/devices"), b.token).send({ token: "shared", platform: "android" });

    const rows = await Device.find({ token: "shared" });
    expect(rows).toHaveLength(1);
    expect(rows[0].userId.toString()).toBe(b.id);
  });
});

describe("DELETE /api/devices/:token", () => {
  it("removes the caller's own token", async () => {
    const u = await makeAccount("user");
    await Device.create({ userId: u.id, token: "tok:with/odd+chars", platform: "android" });
    await auth(request(app).delete(`/api/devices/${encodeURIComponent("tok:with/odd+chars")}`), u.token).expect(204);
    expect(await Device.countDocuments()).toBe(0);
  });

  it("cannot remove someone else's token, and answers the same 204", async () => {
    const owner = await makeAccount("user");
    const other = await makeAccount("user");
    await Device.create({ userId: owner.id, token: "theirs", platform: "android" });
    await auth(request(app).delete("/api/devices/theirs"), other.token).expect(204);
    expect(await Device.countDocuments()).toBe(1);
  });
});

// ── Sending ─────────────────────────────────────────────────────────────

describe("pushService.sendToUsers", () => {
  it("fans out to every device of the user, not just one", async () => {
    const u = await makeAccount("user");
    await Device.create([
      { userId: u.id, token: "phone", platform: "android" },
      { userId: u.id, token: "tablet", platform: "android" },
    ]);

    const res = await pushService.sendToUsers([u.id], { type: "test", data: { title: "hi" } });

    expect(res).toMatchObject({ outcome: "sent", tokenCount: 2, successCount: 2 });
    expect(send.mock.calls[0][0].tokens.sort()).toEqual(["phone", "tablet"]);
    expect(await PushLog.countDocuments({ type: "test", outcome: "sent" })).toBe(1);
  });

  it("prunes tokens FCM reports dead and keeps the rest", async () => {
    const u = await makeAccount("user");
    await Device.create([
      { userId: u.id, token: "alive", platform: "android" },
      { userId: u.id, token: "dead", platform: "android" },
    ]);
    send.mockResolvedValueOnce({ skipped: false, successCount: 1, failureCount: 1, invalidTokens: ["dead"] });

    const res = await pushService.sendToUsers([u.id], { type: "test" });

    expect(res.prunedCount).toBe(1);
    expect((await Device.find()).map((d) => d.token)).toEqual(["alive"]);
  });

  it("never hands a PushKit token to FCM", async () => {
    const u = await makeAccount("user");
    await Device.create([
      { userId: u.id, token: "fcm-token", platform: "ios" },
      { userId: u.id, token: "voip-token", platform: "ios_voip" },
    ]);

    await pushService.sendToUsers([u.id], { type: "test" });

    expect(send.mock.calls[0][0].tokens).toEqual(["fcm-token"]);
    expect(voipSend).not.toHaveBeenCalled();
  });

  it("derives the same CallKit UUID as the app", () => {
    expect(pushService.callKitUuid("65f1a2b3c4d5e6f708192a3b")).toBe(
      "65f1a2b3-c4d5-e6f7-0819-2a3b00000000"
    );
  });

  it("records no_devices without calling the provider", async () => {
    const u = await makeAccount("user");
    const res = await pushService.sendToUsers([u.id], { type: "test" });
    expect(res.outcome).toBe("no_devices");
    expect(send).not.toHaveBeenCalled();
  });

  it("sends and logs nothing while push is unconfigured, but still records the notification", async () => {
    isConfigured.mockReturnValue(false);
    const u = await makeAccount("user");
    await Device.create({ userId: u.id, token: "t", platform: "android" });

    await pushService.notifyNewSubscriber({ creatorId: u.id, userId: u.id, subscriptionId: u.id });

    expect(send.mock.calls.every(([m]) => m.tokens.length === 0)).toBe(true);
    expect(await PushLog.countDocuments()).toBe(0);
    expect(await Notification.countDocuments({ userId: u.id, type: "new_subscriber" })).toBe(1);
  });

  it("a trigger whose send throws resolves anyway — it can never break its caller", async () => {
    const u = await makeAccount("user");
    await Device.create({ userId: u.id, token: "t", platform: "android" });
    send.mockRejectedValue(new Error("FCM is down"));

    await expect(
      pushService.notifyWithdrawalUpdate({ _id: u.id, userId: u.id, status: "paid", credits: 50 })
    ).resolves.toBeNull();
    expect(await PushLog.countDocuments({ outcome: "error" })).toBe(1);
  });

  it("withdrawal hook ignores non-terminal statuses", async () => {
    const u = await makeAccount("service_provider");
    await Device.create({ userId: u.id, token: "t", platform: "android" });
    await pushService.notifyWithdrawalUpdate({ _id: u.id, userId: u.id, status: "processing", credits: 5 });
    await pushService.notifyWithdrawalUpdate({
      _id: u.id,
      userId: u.id,
      status: "rejected",
      credits: 5,
      rejectionReason: "KYC mismatch",
    });
    const sends = sendsOf("withdrawal_update");
    expect(sends).toHaveLength(1);
    expect(sends[0].data.body).toContain("KYC mismatch");
  });
});

// ── Trigger points ──────────────────────────────────────────────────────

describe("withdrawal trigger", () => {
  it("settling a withdrawal pushes the creator once, even if settled twice", async () => {
    const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
    const { markManualPaid } = await import("../src/services/payoutService.js");
    const creator = await makeAccount("service_provider");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });
    const req = await WithdrawalRequest.create({
      userId: creator.id,
      credits: 500,
      amountMinor: 50000,
      payoutMethodId: creator.id,
      payoutMethodLabel: "•••• 6789",
      provider: "manual",
      status: "processing",
      idempotencyKey: `k-${creator.id}`,
    });

    await markManualPaid(req._id.toString());
    await expect(markManualPaid(req._id.toString())).rejects.toThrow();

    const [push] = await waitForSend("withdrawal_update");
    expect(push.data).toMatchObject({ withdrawalId: req._id.toString(), status: "paid", credits: 500 });
    await settle();
    expect(sendsOf("withdrawal_update")).toHaveLength(1);
  });
});


describe("subscription triggers", () => {
  it("a new subscription pushes the creator, and still succeeds when every push throws", async () => {
    const creator = await makeAccount("service_provider", { "pricing.subscriptionWeekly": 100 });
    const user = await makeAccount("user");
    await applyTransaction(user.id, "seed", 500, "test");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });

    await auth(request(app).post("/api/subscriptions"), user.token).send({ creatorId: creator.id }).expect(201);
    const [push] = await waitForSend("new_subscriber");
    expect(push.tokens).toEqual(["creator-phone"]);
    expect(push.data).toMatchObject({ userId: user.id });

    const other = await makeAccount("user");
    await applyTransaction(other.id, "seed", 500, "test");
    send.mockRejectedValue(new Error("FCM is down"));
    await auth(request(app).post("/api/subscriptions"), other.token).send({ creatorId: creator.id }).expect(201);
  });

  it("the expiring-soon sweep announces each period once, and renewal re-arms it", async () => {
    const creator = await makeAccount("service_provider", { "pricing.subscriptionWeekly": 10 });
    const user = await makeAccount("user");
    await applyTransaction(user.id, "seed", 500, "test");
    await Device.create({ userId: user.id, token: "user-phone", platform: "android" });
    const soon = await Subscription.create({
      userId: user.id,
      creatorId: creator.id,
      priceCredits: 10,
      expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
    });
    // Far from expiry, and already lapsed — neither is due a warning.
    const other = await makeAccount("service_provider");
    await Subscription.create({
      userId: user.id,
      creatorId: other.id,
      priceCredits: 10,
      expiresAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
    });

    expect(await notifyExpiringSubscriptions()).toBe(1);
    expect(await notifyExpiringSubscriptions()).toBe(0);
    const [push] = await waitForSend("subscription_expiring");
    expect(push.data.subscriptionId).toBe(soon._id.toString());

    await renewSubscription(user.id, soon._id.toString());
    const renewed = await Subscription.findById(soon._id);
    expect(renewed.expiryNotifiedAt).toBeUndefined();
  });
});

describe("new content fan-out", () => {
  it("pushes live subscribers only, skips blocked ones, and returns before the fan-out", async () => {
    const creator = await makeAccount("service_provider");
    const live = await makeAccount("user");
    const blocked = await makeAccount("user");
    const lapsed = await makeAccount("user");
    const future = new Date(Date.now() + 86_400_000);
    await Subscription.create([
      { userId: live.id, creatorId: creator.id, priceCredits: 1, expiresAt: future },
      { userId: blocked.id, creatorId: creator.id, priceCredits: 1, expiresAt: future },
      { userId: lapsed.id, creatorId: creator.id, priceCredits: 1, expiresAt: new Date(Date.now() - 1000) },
    ]);
    await Block.create({ blockerId: blocked.id, blockedId: creator.id });
    await Device.create([
      { userId: live.id, token: "live", platform: "android" },
      { userId: blocked.id, token: "blocked", platform: "android" },
      { userId: lapsed.id, token: "lapsed", platform: "android" },
    ]);

    await pushService.notifyNewContent({ creatorId: creator.id, contentId: creator.id });

    const sends = sendsOf("new_content");
    expect(sends.flatMap((s) => s.tokens)).toEqual(["live"]);
  });

  it("walks subscribers in FCM-sized batches", async () => {
    const creator = await makeAccount("service_provider");
    const future = new Date(Date.now() + 86_400_000);
    const users = await User.insertMany(
      Array.from({ length: 501 }, (_, i) => ({ name: `u${i}`, role: "user", phone: `+91700${String(i).padStart(7, "0")}` }))
    );
    await Subscription.insertMany(users.map((u) => ({ userId: u._id, creatorId: creator.id, priceCredits: 1, expiresAt: future })));
    await Device.insertMany(users.map((u, i) => ({ userId: u._id, token: `t${i}`, platform: "android" })));

    const res = await pushService.notifyNewContent({ creatorId: creator.id, contentId: creator.id });

    expect(res.recipients).toBe(501);
    expect(sendsOf("new_content").map((s) => s.tokens.length)).toEqual([500, 1]);
  });

  it("a suspended creator's post announces nothing", async () => {
    const creator = await makeAccount("service_provider", { "verification.state": "rejected" });
    const u = await makeAccount("user");
    await Subscription.create({ userId: u.id, creatorId: creator.id, priceCredits: 1, expiresAt: new Date(Date.now() + 86_400_000) });
    await Device.create({ userId: u.id, token: "t", platform: "android" });
    await pushService.notifyNewContent({ creatorId: creator.id, contentId: creator.id });
    expect(sendsOf("new_content")).toHaveLength(0);
  });
});

// ── Realtime: calls and chat ────────────────────────────────────────────

describe("realtime triggers", () => {
  let httpServer;
  let port;
  const clients = [];

  beforeAll(async () => {
    httpServer = http.createServer();
    initRealtime(httpServer);
    await new Promise((r) => httpServer.listen(0, r));
    port = httpServer.address().port;
  });

  afterEach(() => {
    while (clients.length) clients.pop().disconnect();
  });

  afterAll(() => new Promise((r) => httpServer.close(r)));

  const connect = (token) =>
    new Promise((resolve, reject) => {
      const c = ioClient(`http://localhost:${port}`, { auth: { token }, forceNew: true });
      clients.push(c);
      c.on("connect", () => resolve(c));
      c.on("connect_error", reject);
    });
  const once = (c, event) => new Promise((r) => c.once(event, r));

  it("an offline creator with no device is still offline", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    const c = await connect(caller.token);
    const err = once(c, "call:error");
    c.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    expect((await err).code).toBe("provider_offline");
  });

  it("an offline creator with a device is rung by push, gets the ring on connect, and the ring clears", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });

    const callerClient = await connect(caller.token);
    const initiated = once(callerClient, "call:initiated");
    callerClient.emit("call:initiate", { providerId: creator.id, callType: "video" });
    const { callId } = await initiated;

    const [ring] = await waitForSend("call");
    expect(ring.priority).toBe("high");
    expect(ring.ttlMs).toBeGreaterThan(0);
    expect(ring.data).toMatchObject({ callId, callerId: caller.id, callType: "video" });

    // The creator taps the notification: the app opens a socket and receives the same ring.
    const creatorSocket = ioClient(`http://localhost:${port}`, { auth: { token: creator.token }, forceNew: true });
    clients.push(creatorSocket);
    const socketRing = await once(creatorSocket, "call:ring");
    expect(socketRing).toMatchObject({ callId, callType: "video" });

    const accepted = once(callerClient, "call:accepted");
    creatorSocket.emit("call:accept", { callId });
    await accepted;
    const [cleared] = await waitForSend("call_ended");
    expect(cleared.data).toMatchObject({ callId, reason: "answered" });
    // Answered is not missed: nothing for the phone to show.
    expect(cleared.data.title).toBeUndefined();
  });

  it("an iPhone creator with only a PushKit token is rung by VoIP push, not FCM", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "iphone-voip", platform: "ios_voip" });

    const c = await connect(caller.token);
    const initiated = once(c, "call:initiated");
    c.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    const { callId } = await initiated;

    const deadline = Date.now() + 3000;
    while (!voipSend.mock.calls.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const [voip] = voipSend.mock.calls[0];
    expect(voip.tokens).toEqual(["iphone-voip"]);
    expect(voip.ttlMs).toBeGreaterThan(0);
    expect(voip.data).toMatchObject({
      type: "call",
      callId,
      id: pushService.callKitUuid(callId),
      callType: "audio",
    });
    expect(voip.data.expiresAt).toBeGreaterThan(Date.now());
    // FCM had no token to send to.
    expect(sendsOf("call").every((m) => !m.tokens.includes("iphone-voip"))).toBe(true);
    await settle();
    expect(await PushLog.countDocuments({ type: "call_voip", outcome: "sent" })).toBe(1);
  });

  it("an iPhone creator is still offline when PushKit is unconfigured and FCM has no token", async () => {
    voipConfigured.mockReturnValue(false);
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "iphone-voip", platform: "ios_voip" });
    const c = await connect(caller.token);
    const err = once(c, "call:error");
    c.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    expect((await err).code).toBe("provider_offline");
    expect(voipSend).not.toHaveBeenCalled();
  });

  it("prunes a PushKit token APNs reports dead", async () => {
    const creator = await makeAccount("service_provider");
    await Device.create([
      { userId: creator.id, token: "voip-alive", platform: "ios_voip" },
      { userId: creator.id, token: "voip-dead", platform: "ios_voip" },
    ]);
    voipSend.mockResolvedValueOnce({ skipped: false, successCount: 1, failureCount: 1, invalidTokens: ["voip-dead"] });

    const res = await pushService.sendVoipToUser(creator.id, { data: { type: "call" }, ttlMs: 1000 });

    expect(res.prunedCount).toBe(1);
    expect((await Device.find()).map((d) => d.token)).toEqual(["voip-alive"]);
  });

  it("an unanswered pushed ring is cleared when it goes missed", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });

    const c = await connect(caller.token);
    const missed = once(c, "call:missed");
    c.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    const { callId } = await missed;

    const [cleared] = await waitForSend("call_ended");
    expect(cleared.data).toMatchObject({ callId, reason: "missed", callType: "audio" });
    // Unanswered, so the phone shows who it missed.
    expect(cleared.data.title).toBe("Missed call");
    expect(cleared.data.body).toBeTruthy();
    expect((await Call.findById(callId)).status).toBe("missed");
  });

  it("a stale socket dropping after a reconnect does not end the call", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    const oldSocket = await connect(creator.token);
    const callerClient = await connect(caller.token);

    const ring = once(oldSocket, "call:ring");
    callerClient.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    const { callId } = await ring;

    const newSocket = await connect(creator.token);
    const accepted = once(callerClient, "call:accepted");
    newSocket.emit("call:accept", { callId });
    await accepted;

    oldSocket.disconnect();
    await settle();
    expect((await Call.findById(callId)).status).toBe("ongoing");
  });

  it("a call still rings over the socket when every push throws", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });
    send.mockRejectedValue(new Error("FCM is down"));

    const creatorClient = await connect(creator.token);
    const callerClient = await connect(caller.token);
    const ring = once(creatorClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    expect((await ring).callerId).toBe(caller.id);
  });

  it("Decline on the notification rejects the call over REST, with no socket", async () => {
    const creator = await makeAccount("service_provider");
    const caller = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });

    const c = await connect(caller.token);
    const initiated = once(c, "call:initiated");
    c.emit("call:initiate", { providerId: creator.id, callType: "audio" });
    const { callId } = await initiated;

    // Someone else can't decline it.
    await auth(request(app).post(`/api/calls/${callId}/reject`), caller.token).expect(404);

    const rejected = once(c, "call:rejected");
    await auth(request(app).post(`/api/calls/${callId}/reject`), creator.token).expect(204);
    expect((await rejected).callId).toBe(callId);
    expect((await Call.findById(callId)).status).toBe("rejected");
    const [cleared] = await waitForSend("call_ended");
    expect(cleared.data.reason).toBe("rejected");

    // Already over: a second tap is a clean 404, not a crash.
    await auth(request(app).post(`/api/calls/${callId}/reject`), creator.token).expect(404);
  });

  it("an inline reply sends over REST, reaches the peer's socket, and is idempotent", async () => {
    const creator = await makeAccount("service_provider");
    const user = await makeAccount("user");
    const u = await connect(user.token);
    const started = once(u, "chat:session:started");
    u.emit("chat:session:start", { creatorId: creator.id });
    const { threadId } = await started;

    const arrived = once(u, "chat:message:new");
    const sent = await auth(request(app).post(`/api/chat/threads/${threadId}/messages`), creator.token)
      .send({ body: "Yes, 9pm works!", clientMessageId: "n-1" })
      .expect(201);
    expect((await arrived).body).toBe("Yes, 9pm works!");

    const again = await auth(request(app).post(`/api/chat/threads/${threadId}/messages`), creator.token)
      .send({ body: "Yes, 9pm works!", clientMessageId: "n-1" })
      .expect(200);
    expect(again.body).toMatchObject({ messageId: sent.body.messageId, duplicate: true });
  });

  it("an inline reply into a paid chat with no live session is refused with 409", async () => {
    const creator = await makeAccount("service_provider", { "pricing.chatPerMinute": 5 });
    const user = await makeAccount("user");
    const { default: ChatThread } = await import("../src/models/ChatThread.js");
    const thread = await ChatThread.create({ userId: user.id, creatorId: creator.id });
    await applyTransaction(user.id, "seed", 500, "test");

    await auth(request(app).post(`/api/chat/threads/${thread._id}/messages`), user.token)
      .send({ body: "hi" })
      .expect(409);
  });

  it("a chat message pushes the peer with the sender's name and a preview", async () => {
    const creator = await makeAccount("service_provider");
    const user = await makeAccount("user");
    await Device.create({ userId: creator.id, token: "creator-phone", platform: "android" });

    const u = await connect(user.token);
    const started = once(u, "chat:session:started");
    u.emit("chat:session:start", { creatorId: creator.id });
    const { threadId } = await started;

    const ack = once(u, "chat:message:ack");
    u.emit("chat:message:send", { threadId, body: "hey there", clientMessageId: "c1" });
    const { messageId } = await ack;

    const [push] = await waitForSend("chat_message");
    expect(push.tokens).toEqual(["creator-phone"]);
    expect(push.collapseKey).toBe(`chat_${threadId}`);
    expect(push.data).toMatchObject({ threadId, messageId, senderId: user.id, body: "hey there" });
  });
});

// ── Admin ───────────────────────────────────────────────────────────────

describe("admin push endpoints", () => {
  const makeAdmin = async () => {
    const admin = await User.create({ email: `a${phoneSeq++}@fidha.test`, passwordHash: "x", name: "A", role: "admin" });
    return signToken({ id: admin._id, role: "admin" });
  };

  it("rejects non-admins", async () => {
    const u = await makeAccount("user");
    await auth(request(app).get("/api/admin/push/status"), u.token).expect(403);
    await auth(request(app).post("/api/admin/push/test"), u.token).send({ userId: u.id }).expect(403);
  });

  it("reports status, sends a test, lists the log and a user's devices, and removes one", async () => {
    const adminToken = await makeAdmin();
    const u = await makeAccount("user");
    const device = await Device.create({ userId: u.id, token: "abcdefghijklmnopqrstuvwxyz", platform: "android" });

    const test = await auth(request(app).post("/api/admin/push/test"), adminToken)
      .send({ userId: u.id, title: "Hello" })
      .expect(200);
    expect(test.body).toMatchObject({ outcome: "sent", successCount: 1 });
    expect(sendsOf("test")[0].data.title).toBe("Hello");

    const status = await auth(request(app).get("/api/admin/push/status"), adminToken).expect(200);
    expect(status.body).toMatchObject({
      configured: true,
      projectId: "fidha-test",
      devices: { total: 1, usersWithDevices: 1, byPlatform: { android: 1 } },
    });
    expect(status.body.last7Days.byOutcome.sent.delivered).toBe(1);

    const log = await auth(request(app).get("/api/admin/push/log?type=test"), adminToken).expect(200);
    expect(log.body.entries[0]).toMatchObject({ type: "test", outcome: "sent", user: { id: u.id } });
    await auth(request(app).get("/api/admin/push/log?type=bogus"), adminToken).expect(400);

    const devices = await auth(request(app).get(`/api/admin/users/${u.id}/devices`), adminToken).expect(200);
    expect(devices.body.devices[0].tokenPreview).toBe("abcdefgh…uvwxyz");

    await auth(request(app).delete(`/api/admin/devices/${device._id}`), adminToken).expect(204);
    await auth(request(app).delete(`/api/admin/devices/${device._id}`), adminToken).expect(404);
  });

  it("a test send to an unknown user is a 404, and an FCM rejection a 502", async () => {
    const adminToken = await makeAdmin();
    await auth(request(app).post("/api/admin/push/test"), adminToken)
      .send({ userId: "64b000000000000000000000" })
      .expect(404);

    const u = await makeAccount("user");
    await Device.create({ userId: u.id, token: "t", platform: "android" });
    send.mockRejectedValue(new Error("invalid credential"));
    await auth(request(app).post("/api/admin/push/test"), adminToken).send({ userId: u.id }).expect(502);
  });
});
