import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
// The admin refund path runs inside a Mongo transaction (money movement), which needs a
// replica set — same requirement as subscriptionApi.test.js / walletServiceAtomicity.test.js.
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

// The razorpay provider adapter is mocked at the module boundary, exactly like
// otp/providers/msg91.js and storage/providers/s3.js — this file tests the wiring
// (routes -> controllers -> topupService -> provider contract), not the SDK or the crypto.
// razorpayProvider.test.js covers the real signature-verification logic separately.
const createOrder = jest.fn(async ({ orderId }) => ({ providerOrderId: `rzp_order_${orderId}`, mode: "test" }));
const parseWebhook = jest.fn();
const verifyPayment = jest.fn();
const refundPayment = jest.fn();
const fetchPaidPayment = jest.fn(async () => null);
const getMode = jest.fn(async () => "test");
const setMode = jest.fn(async (mode) => ({ mode, updatedAt: new Date() }));
const isModeConfigured = jest.fn((mode) => mode === "test");
const publicConfig = jest.fn(async () => ({ mode: "test", keyId: "rzp_test_mockkey" }));
const isConfigured = jest.fn(() => true);

jest.unstable_mockModule("../src/services/topup/providers/razorpay.js", () => ({
  name: "razorpay",
  isConfigured,
  isModeConfigured,
  getMode,
  setMode,
  publicConfig,
  createOrder,
  parseWebhook,
  verifyPayment,
  refundPayment,
  fetchPaidPayment,
}));

const { createApp } = await import("../src/app.js");
const { default: PaymentOrder } = await import("../src/models/PaymentOrder.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: WalletTransaction } = await import("../src/models/WalletTransaction.js");
const { default: User } = await import("../src/models/User.js");
const { hashPassword, signToken, provisionUser } = await import("../src/services/authService.js");

const app = createApp();
const WALLET_BASE = "/api/wallet/topup";
const ADMIN_BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9188${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;
let adminToken;

beforeAll(async () => {
  await connectTestReplSet();
  await PaymentOrder.syncIndexes();
});

beforeEach(async () => {
  process.env.TOPUP_PROVIDER = "razorpay";
  jest.clearAllMocks();
  createOrder.mockImplementation(async ({ orderId }) => ({ providerOrderId: `rzp_order_${orderId}`, mode: "test" }));
  getMode.mockImplementation(async () => "test");
  setMode.mockImplementation(async (mode) => ({ mode, updatedAt: new Date() }));
  isModeConfigured.mockImplementation((mode) => mode === "test");
  publicConfig.mockImplementation(async () => ({ mode: "test", keyId: "rzp_test_mockkey" }));
  isConfigured.mockImplementation(() => true);
  fetchPaidPayment.mockImplementation(async () => null);

  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });

  const admin = await User.create({
    email: `admin-${phoneSeq}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });
});

afterEach(async () => {
  delete process.env.TOPUP_PROVIDER;
  await clearTestReplSet();
});

afterAll(async () => {
  await closeTestReplSet();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const createTopupOrder = (packageId = "starter") =>
  asUser(request(app).post(`${WALLET_BASE}/order`)).send({ packageId });

describe("GET /api/wallet/topup/config", () => {
  it("returns the provider name, active mode and public key id", async () => {
    const res = await asUser(request(app).get(`${WALLET_BASE}/config`));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ provider: "razorpay", mode: "test", keyId: "rzp_test_mockkey" });
  });

  it("401s without a token", async () => {
    expect((await request(app).get(`${WALLET_BASE}/config`)).status).toBe(401);
  });

  it("503s when the active mode has no key pair configured", async () => {
    publicConfig.mockRejectedValueOnce(Object.assign(new Error("not configured"), { status: 503 }));
    const res = await asUser(request(app).get(`${WALLET_BASE}/config`));
    expect(res.status).toBe(503);
  });
});

describe("POST /api/wallet/topup/order (razorpay)", () => {
  it("creates an order via the provider and credits nothing yet", async () => {
    const res = await createTopupOrder();
    expect(res.status).toBe(201);
    expect(res.body.provider).toBe("razorpay");
    expect(res.body.mode).toBe("test");
    expect(res.body.providerOrderId).toContain("rzp_order_");
    expect(createOrder).toHaveBeenCalledTimes(1);
    expect((await Wallet.findOne({ userId: user._id }))?.balance ?? 0).toBe(0);
  });
});

describe("a failed attempt followed by a successful retry on the same order", () => {
  it("still credits when payment.captured arrives after payment.failed", async () => {
    const created = await createTopupOrder();
    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_declined",
      status: "failed",
      failureReason: "UPI declined",
    });
    await request(app).post(`${WALLET_BASE}/webhook`).send({});
    expect((await PaymentOrder.findById(created.body.id)).status).toBe("failed");

    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_ok",
      status: "paid",
    });
    const res = await request(app).post(`${WALLET_BASE}/webhook`).send({});

    expect(res.body.credited).toBe(true);
    const order = await PaymentOrder.findById(created.body.id);
    expect(order.status).toBe("paid");
    expect(order.providerPaymentId).toBe("pay_ok");
    expect(order.failureReason).toBeUndefined();
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
  });

  it("lets verify credit an order an earlier attempt marked failed", async () => {
    const created = await createTopupOrder();
    await PaymentOrder.updateOne({ _id: created.body.id }, { status: "failed" });
    verifyPayment.mockResolvedValueOnce(true);

    const res = await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_ok",
      signature: "sig_ok",
    });

    expect(res.body.credited).toBe(true);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
  });

  it("a payment.failed after the order is paid does not un-pay it", async () => {
    const created = await createTopupOrder();
    verifyPayment.mockResolvedValueOnce(true);
    await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_ok",
      signature: "sig_ok",
    });
    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_other",
      status: "failed",
    });
    await request(app).post(`${WALLET_BASE}/webhook`).send({});

    expect((await PaymentOrder.findById(created.body.id)).status).toBe("paid");
  });
});

describe("POST /api/wallet/topup/orders/:id/sync — ask the provider directly", () => {
  const sync = (id, token = userToken) =>
    request(app).post(`${WALLET_BASE}/orders/${id}/sync`).set("Authorization", `Bearer ${token}`);

  it("credits when the provider reports a paid payment, with the order's pinned mode", async () => {
    const created = await createTopupOrder();
    fetchPaidPayment.mockResolvedValueOnce("pay_upi");

    const res = await sync(created.body.id);

    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(true);
    expect(res.body.order.status).toBe("paid");
    expect(res.body.order.providerPaymentId).toBe("pay_upi");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(fetchPaidPayment).toHaveBeenCalledWith({
      providerOrderId: created.body.providerOrderId,
      amountMinor: created.body.amountMinor,
      currency: "INR",
      mode: "test",
    });
  });

  it("credits nothing when the provider has no paid payment", async () => {
    const created = await createTopupOrder();
    const res = await sync(created.body.id);
    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(false);
    expect(res.body.order.status).toBe("created");
    expect((await Wallet.findOne({ userId: user._id }))?.balance ?? 0).toBe(0);
  });

  it("credits exactly once however many times it is called", async () => {
    const created = await createTopupOrder();
    fetchPaidPayment.mockResolvedValue("pay_upi");
    await Promise.all([sync(created.body.id), sync(created.body.id), sync(created.body.id)]);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(await WalletTransaction.countDocuments({ type: "topup" })).toBe(1);
  });

  it("does not ask the provider about an order already paid", async () => {
    const created = await createTopupOrder();
    fetchPaidPayment.mockResolvedValueOnce("pay_upi");
    await sync(created.body.id);
    const res = await sync(created.body.id);
    expect(res.body.credited).toBe(false);
    expect(fetchPaidPayment).toHaveBeenCalledTimes(1);
  });

  it("404s on someone else's order or a malformed id", async () => {
    const created = await createTopupOrder();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });
    expect((await sync(created.body.id, strangerToken)).status).toBe(404);
    expect((await sync("not-an-id")).status).toBe(404);
    expect(fetchPaidPayment).not.toHaveBeenCalled();
  });

  it("401s without a token", async () => {
    const created = await createTopupOrder();
    expect((await request(app).post(`${WALLET_BASE}/orders/${created.body.id}/sync`)).status).toBe(401);
  });
});

describe("POST /api/wallet/topup/verify — client-side fast path", () => {
  it("credits the wallet on a valid signature", async () => {
    const created = await createTopupOrder();
    verifyPayment.mockResolvedValueOnce(true);

    const res = await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_1",
      signature: "sig_1",
    });

    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(true);
    expect(res.body.order.status).toBe("paid");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(verifyPayment).toHaveBeenCalledWith({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_1",
      signature: "sig_1",
      // Pinned from what createOrder returned when the order was made, not re-derived from
      // whatever mode happens to be active at verify time — see razorpayProvider.test.js's
      // "mode-pinning" group for the real signature-level guarantee.
      mode: "test",
    });
  });

  it("400s and credits nothing on an invalid signature", async () => {
    const created = await createTopupOrder();
    verifyPayment.mockResolvedValueOnce(false);

    const res = await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_1",
      signature: "bad_sig",
    });

    expect(res.status).toBe(400);
    expect((await Wallet.findOne({ userId: user._id }))?.balance ?? 0).toBe(0);
  });

  it("is a no-op (not an error) if the webhook already credited the order first", async () => {
    const created = await createTopupOrder();
    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_webhook",
      status: "paid",
    });
    await request(app).post(`${WALLET_BASE}/webhook`).send({});

    verifyPayment.mockResolvedValueOnce(true);
    const res = await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_1",
      signature: "sig_1",
    });

    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(false);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(await WalletTransaction.countDocuments({ type: "topup" })).toBe(1);
  });

  it("never lets a verify call settle someone else's order (404)", async () => {
    const created = await createTopupOrder();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app)
      .post(`${WALLET_BASE}/verify`)
      .set("Authorization", `Bearer ${strangerToken}`)
      .send({ orderId: created.body.id, paymentId: "pay_1", signature: "sig_1" });

    expect(res.status).toBe(404);
    expect(verifyPayment).not.toHaveBeenCalled();
  });

  it("400s on a missing field", async () => {
    const res = await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({ orderId: "x" });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/wallet/topup/webhook (razorpay)", () => {
  it("credits the wallet on a paid event", async () => {
    const created = await createTopupOrder();
    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_1",
      status: "paid",
    });

    const res = await request(app).post(`${WALLET_BASE}/webhook`).send({});
    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(true);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
  });

  it("never double-credits: verify then webhook race is a no-op the second time", async () => {
    const created = await createTopupOrder();

    verifyPayment.mockResolvedValueOnce(true);
    await asUser(request(app).post(`${WALLET_BASE}/verify`)).send({
      orderId: created.body.id,
      paymentId: "pay_1",
      signature: "sig_1",
    });

    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_1",
      status: "paid",
    });
    const res = await request(app).post(`${WALLET_BASE}/webhook`).send({});

    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(false);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(await WalletTransaction.countDocuments({ type: "topup" })).toBe(1);
  });

  it("acknowledges an 'ignored' event without touching any order", async () => {
    const created = await createTopupOrder();
    parseWebhook.mockResolvedValueOnce({ providerOrderId: null, providerPaymentId: null, status: "ignored" });

    const res = await request(app).post(`${WALLET_BASE}/webhook`).send({});
    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(false);
    expect(res.body.order).toBeNull();
    expect((await PaymentOrder.findById(created.body.id)).status).toBe("created");
  });

  it("propagates a signature-verification rejection from the provider", async () => {
    parseWebhook.mockRejectedValueOnce(Object.assign(new Error("invalid webhook signature"), { status: 400 }));
    const res = await request(app).post(`${WALLET_BASE}/webhook`).send({});
    expect(res.status).toBe(400);
  });
});

describe("Admin — GET/PATCH /api/admin/payment-settings", () => {
  it("reports the active mode and which modes are configured", async () => {
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/payment-settings`));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ provider: "razorpay", mode: "test", availableModes: ["test"] });
  });

  it("switches the mode and audit-logs the change", async () => {
    const res = await asAdmin(request(app).patch(`${ADMIN_BASE}/payment-settings`)).send({ mode: "live" });
    expect(res.status).toBe(200);
    expect(setMode).toHaveBeenCalledWith("live", expect.anything());

    const logs = await asAdmin(
      request(app).get(`${ADMIN_BASE}/audit-logs`).query({ action: "admin_razorpay_mode_change" })
    );
    expect(logs.body.logs?.length ?? logs.body.length ?? 0).toBeGreaterThan(0);
  });

  it("400s without a mode", async () => {
    const res = await asAdmin(request(app).patch(`${ADMIN_BASE}/payment-settings`)).send({});
    expect(res.status).toBe(400);
  });

  it("403s for a non-admin", async () => {
    const res = await asUser(request(app).get(`${ADMIN_BASE}/payment-settings`));
    expect(res.status).toBe(403);
  });
});

describe("Admin — GET /api/admin/topup/orders", () => {
  it("lists orders across users, newest first", async () => {
    await createTopupOrder("starter");
    await createTopupOrder("regular");

    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/topup/orders`));
    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(2);
    expect(res.body.orders[0].userId).toBe(String(user._id));
  });

  it("filters by status", async () => {
    await createTopupOrder();
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/topup/orders`).query({ status: "paid" }));
    expect(res.status).toBe(200);
    expect(res.body.orders).toHaveLength(0);
  });

  it("400s on an unknown status", async () => {
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/topup/orders`).query({ status: "bogus" }));
    expect(res.status).toBe(400);
  });
});

describe("Admin — POST /api/admin/topup/orders/:id/refund", () => {
  const payAndCredit = async () => {
    const created = await createTopupOrder();
    parseWebhook.mockResolvedValueOnce({
      providerOrderId: created.body.providerOrderId,
      providerPaymentId: "pay_1",
      status: "paid",
    });
    await request(app).post(`${WALLET_BASE}/webhook`).send({});
    return created.body.id;
  };

  it("refunds a paid order, reverses the credits, and audit-logs it", async () => {
    const orderId = await payAndCredit();
    refundPayment.mockResolvedValueOnce({ refundId: "rfnd_1" });

    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/topup/orders/${orderId}/refund`));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("refunded");
    expect(res.body.refundId).toBe("rfnd_1");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(0);
    expect(refundPayment).toHaveBeenCalledWith(
      expect.objectContaining({ providerPaymentId: "pay_1", mode: "test" })
    );

    const reversal = await WalletTransaction.findOne({ userId: user._id, type: "topup_reversal" });
    expect(reversal.amount).toBe(-100);
  });

  it("409s refunding an order that isn't paid", async () => {
    const created = await createTopupOrder();
    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/topup/orders/${created.body.id}/refund`));
    expect(res.status).toBe(409);
    expect(refundPayment).not.toHaveBeenCalled();
  });

  it("422s when the wallet balance is already below the credited amount (already spent)", async () => {
    const orderId = await payAndCredit();
    // Spend the credits elsewhere before the refund is attempted.
    await Wallet.updateOne({ userId: user._id }, { $set: { balance: 20 } });

    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/topup/orders/${orderId}/refund`));
    expect(res.status).toBe(422);
    expect(refundPayment).not.toHaveBeenCalled();
    expect((await PaymentOrder.findById(orderId)).status).toBe("paid");
  });

  it("502s and leaves the order paid if the provider refund call fails", async () => {
    const orderId = await payAndCredit();
    refundPayment.mockRejectedValueOnce(Object.assign(new Error("gateway down"), { status: 502 }));

    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/topup/orders/${orderId}/refund`));
    expect(res.status).toBe(502);
    expect((await PaymentOrder.findById(orderId)).status).toBe("paid");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
  });

  it("404s an unknown order id and 400s a malformed one", async () => {
    const missing = await asAdmin(
      request(app).post(`${ADMIN_BASE}/topup/orders/507f1f77bcf86cd799439011/refund`)
    );
    expect(missing.status).toBe(404);

    const malformed = await asAdmin(request(app).post(`${ADMIN_BASE}/topup/orders/not-an-id/refund`));
    expect(malformed.status).toBe(400);
  });

  it("403s for a non-admin", async () => {
    const orderId = await payAndCredit();
    const res = await asUser(request(app).post(`${ADMIN_BASE}/topup/orders/${orderId}/refund`));
    expect(res.status).toBe(403);
  });
});
