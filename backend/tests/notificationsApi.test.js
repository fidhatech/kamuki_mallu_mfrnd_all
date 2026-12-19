import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// Push itself is off in these tests: the list must be written regardless.
const isConfigured = jest.fn(() => false);
const send = jest.fn(async () => ({ skipped: true, successCount: 0, failureCount: 0, invalidTokens: [] }));
jest.unstable_mockModule("../src/services/push/providers/firebase.js", () => ({
  name: "firebase",
  MULTICAST_LIMIT: 500,
  isConfigured,
  projectId: () => null,
  send,
}));

const { createApp } = await import("../src/app.js");
const { default: Notification } = await import("../src/models/Notification.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");
const pushService = await import("../src/services/pushService.js");

const app = createApp();
const BASE = "/api/notifications";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;
const makeAccount = async (role = "user") => {
  const account = await provisionUser({ phone: uniquePhone(), name: role, role });
  return { id: account._id.toString(), token: signToken({ id: account._id, role }) };
};
const as = (req, token) => req.set("Authorization", `Bearer ${token}`);

/** Triggers are fire-and-forget: wait for their rows to land. */
const waitForRows = async (userId, count) => {
  const deadline = Date.now() + 3000;
  while ((await Notification.countDocuments({ userId })) < count) {
    if (Date.now() > deadline) throw new Error(`expected ${count} notifications`);
    await new Promise((r) => setTimeout(r, 20));
  }
};

beforeAll(async () => {
  await connectTestDb();
  await Notification.syncIndexes();
});

beforeEach(() => isConfigured.mockReturnValue(false));

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 100));
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("recording", () => {
  it("records a notification even with push unconfigured, with its deep-link data", async () => {
    const creator = await makeAccount("service_provider");
    const fan = await makeAccount();
    pushService.notifyNewSubscriber({ creatorId: creator.id, userId: fan.id, subscriptionId: fan.id });
    await waitForRows(creator.id, 1);

    const res = await as(request(app).get(BASE), creator.token);
    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(1);
    expect(res.body.notifications[0]).toMatchObject({
      type: "new_subscriber",
      title: "New subscriber",
      read: false,
      data: { subscriptionId: fan.id, userId: fan.id },
    });
    expect(res.body.notifications[0].data.title).toBeUndefined();
  });

  it("keeps chat messages, call rings and answered-ring clears out of the list", async () => {
    const u = await makeAccount();
    await pushService.sendToUsers([u.id], { type: "chat_message", data: { title: "Aria", body: "hi" } });
    await pushService.sendToUsers([u.id], { type: "call", data: { title: "Incoming call", body: "Aria" } });
    await pushService.sendToUsers([u.id], { type: "call_ended", data: { callId: "c", reason: "answered" } });
    await pushService.sendToUsers([u.id], {
      type: "call_ended",
      data: { callId: "c2", reason: "missed", title: "Missed call", body: "Aria" },
    });
    const rows = await Notification.find({ userId: u.id });
    expect(rows.map((r) => r.type)).toEqual(["call_ended"]);
  });

  it("records a payment and a refund", async () => {
    const u = await makeAccount();
    pushService.notifyPayment({ userId: u.id, orderId: u.id, credits: 120, amountMinor: 9900 });
    pushService.notifyPayment({ userId: u.id, orderId: u.id, credits: 120, amountMinor: 9900, refunded: true });
    await waitForRows(u.id, 2);
    const rows = await Notification.find({ userId: u.id }).sort({ createdAt: 1, _id: 1 });
    expect(rows.map((r) => r.title).sort()).toEqual(["120 coins added", "Payment refunded"].sort());
    expect(rows.find((r) => r.data.get("status") === "paid").body).toContain("₹99");
  });

  it("records a top-up the moment the payment webhook credits the wallet", async () => {
    const u = await makeAccount();
    const created = await as(request(app).post("/api/wallet/topup/order"), u.token).send({ packageId: "starter" });
    await request(app).post("/api/wallet/topup/webhook").send({ providerOrderId: created.body.providerOrderId });
    await waitForRows(u.id, 1);
    const [row] = await Notification.find({ userId: u.id });
    expect(row.type).toBe("payment_update");
    expect(row.data.get("orderId")).toBe(created.body.id);
  });
});

describe("GET /api/notifications", () => {
  it("requires auth", async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
  });

  it("pages newest first by cursor and shows only the caller's own", async () => {
    const u = await makeAccount();
    const other = await makeAccount();
    for (let i = 0; i < 5; i += 1) {
      await Notification.create({ userId: u.id, type: "test", title: `n${i}`, createdAt: new Date(Date.now() + i) });
    }
    await Notification.create({ userId: other.id, type: "test", title: "not yours" });

    const first = await as(request(app).get(`${BASE}?limit=3`), u.token);
    expect(first.body.notifications.map((n) => n.title)).toEqual(["n4", "n3", "n2"]);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await as(request(app).get(`${BASE}?limit=3&cursor=${first.body.nextCursor}`), u.token);
    expect(second.body.notifications.map((n) => n.title)).toEqual(["n1", "n0"]);
    expect(second.body.nextCursor).toBeNull();
  });
});

describe("marking read", () => {
  it("marks one read, idempotently, and never someone else's", async () => {
    const u = await makeAccount();
    const other = await makeAccount();
    const [a] = await Notification.create([
      { userId: u.id, type: "test", title: "a" },
      { userId: u.id, type: "test", title: "b" },
    ]);

    const res = await as(request(app).post(`${BASE}/${a.id}/read`), u.token);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ notification: { id: a.id, read: true }, unreadCount: 1 });
    const firstReadAt = (await Notification.findById(a.id)).readAt;
    await as(request(app).post(`${BASE}/${a.id}/read`), u.token);
    expect((await Notification.findById(a.id)).readAt).toEqual(firstReadAt);

    expect((await as(request(app).post(`${BASE}/${a.id}/read`), other.token)).status).toBe(404);
    expect((await as(request(app).post(`${BASE}/not-an-id/read`), u.token)).status).toBe(400);
  });

  it("marks all read and the unread count follows", async () => {
    const u = await makeAccount();
    await Notification.create([
      { userId: u.id, type: "test", title: "a" },
      { userId: u.id, type: "test", title: "b" },
    ]);
    expect((await as(request(app).get(`${BASE}/unread-count`), u.token)).body.unreadCount).toBe(2);
    const res = await as(request(app).post(`${BASE}/read-all`), u.token);
    expect(res.body).toMatchObject({ updated: 2, unreadCount: 0 });
    expect((await as(request(app).get(`${BASE}/unread-count`), u.token)).body.unreadCount).toBe(0);
  });
});
