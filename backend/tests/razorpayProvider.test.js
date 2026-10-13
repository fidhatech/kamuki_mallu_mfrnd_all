import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// The Razorpay SDK is mocked at the module boundary, exactly like msg91.js/s3.js — no test
// ever calls the real Razorpay API. Signature verification (parseWebhook/verifyPayment) is
// pure crypto and deliberately NOT mocked below, since that logic is the whole point of this
// file: it is the one thing standing between "anyone can POST fake payment confirmations" and
// a safe webhook.
const ordersCreate = jest.fn();
const paymentsRefund = jest.fn();
const ordersFetchPayments = jest.fn();
const paymentsCapture = jest.fn();
let constructorCalls = [];
class MockRazorpay {
  constructor(opts) {
    constructorCalls.push(opts);
    this.orders = { create: ordersCreate, fetchPayments: ordersFetchPayments };
    this.payments = { refund: paymentsRefund, capture: paymentsCapture };
  }
}
jest.unstable_mockModule("razorpay", () => ({ default: MockRazorpay }));

const razorpay = await import("../src/services/topup/providers/razorpay.js");
const { default: PaymentGatewaySetting } = await import("../src/models/PaymentGatewaySetting.js");

const ENV_KEYS = [
  "RAZORPAY_TEST_KEY_ID",
  "RAZORPAY_TEST_KEY_SECRET",
  "RAZORPAY_LIVE_KEY_ID",
  "RAZORPAY_LIVE_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "RAZORPAY_DEFAULT_MODE",
];

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(() => {
  ENV_KEYS.forEach((k) => delete process.env[k]);
  ordersCreate.mockReset();
  paymentsRefund.mockReset();
  ordersFetchPayments.mockReset();
  paymentsCapture.mockReset();
  constructorCalls = [];
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  // Jest's node testEnvironment shares the real `process` across test files in the same
  // worker — leaving a key pair set here could make an unrelated file's "provider not
  // configured" test suddenly see razorpay as configured and attempt a real API call.
  ENV_KEYS.forEach((k) => delete process.env[k]);
  await closeTestDb();
});

describe("isConfigured / isModeConfigured", () => {
  it("is false with no keys set at all", () => {
    expect(razorpay.isConfigured()).toBe(false);
    expect(razorpay.isModeConfigured("test")).toBe(false);
    expect(razorpay.isModeConfigured("live")).toBe(false);
  });

  it("is true once at least one full key pair is set", () => {
    process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_id";
    process.env.RAZORPAY_TEST_KEY_SECRET = "test_secret";
    expect(razorpay.isConfigured()).toBe(true);
    expect(razorpay.isModeConfigured("test")).toBe(true);
    expect(razorpay.isModeConfigured("live")).toBe(false);
  });

  it("is false if only one half of a pair is set", () => {
    process.env.RAZORPAY_LIVE_KEY_ID = "rzp_live_id";
    expect(razorpay.isModeConfigured("live")).toBe(false);
  });
});

describe("getMode / setMode — the DB-backed runtime toggle", () => {
  it("defaults to RAZORPAY_DEFAULT_MODE when no setting document exists", async () => {
    process.env.RAZORPAY_DEFAULT_MODE = "live";
    expect(await razorpay.getMode()).toBe("live");
  });

  it("defaults to 'test' when nothing is configured at all", async () => {
    expect(await razorpay.getMode()).toBe("test");
  });

  it("setMode persists and getMode reflects it immediately — no restart needed", async () => {
    process.env.RAZORPAY_LIVE_KEY_ID = "rzp_live_id";
    process.env.RAZORPAY_LIVE_KEY_SECRET = "live_secret";
    const adminId = new mongoose.Types.ObjectId();

    const result = await razorpay.setMode("live", adminId);
    expect(result.mode).toBe("live");
    expect(await razorpay.getMode()).toBe("live");

    const doc = await PaymentGatewaySetting.findOne({ provider: "razorpay" });
    expect(doc.mode).toBe("live");
    expect(doc.updatedBy.toString()).toBe(adminId.toString());
  });

  it("refuses to switch into a mode whose key pair is not configured (422)", async () => {
    await expect(razorpay.setMode("live", null)).rejects.toMatchObject({ status: 422 });
  });

  it("rejects a nonsense mode value (400)", async () => {
    await expect(razorpay.setMode("bogus", null)).rejects.toMatchObject({ status: 400 });
  });
});

describe("publicConfig / createOrder", () => {
  beforeEach(() => {
    process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_abc";
    process.env.RAZORPAY_TEST_KEY_SECRET = "test_secret";
  });

  it("exposes the active mode's public key id, never the secret", async () => {
    const cfg = await razorpay.publicConfig();
    expect(cfg).toEqual({ mode: "test", keyId: "rzp_test_abc" });
    expect(JSON.stringify(cfg)).not.toContain("test_secret");
  });

  it("creates an order via the SDK and returns its provider order id", async () => {
    ordersCreate.mockResolvedValueOnce({ id: "order_abc123" });

    const result = await razorpay.createOrder({
      orderId: "internal-1",
      amountMinor: 9900,
      currency: "INR",
      userId: "user-1",
    });

    expect(result).toEqual({ providerOrderId: "order_abc123", mode: "test" });
    expect(ordersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 9900, currency: "INR", receipt: "internal-1" })
    );
  });

  it("wraps an SDK failure as a 502, not a raw throw", async () => {
    ordersCreate.mockRejectedValueOnce(new Error("upstream network error"));
    await expect(
      razorpay.createOrder({ orderId: "x", amountMinor: 100, currency: "INR", userId: "u" })
    ).rejects.toMatchObject({ status: 502 });
  });

  it("503s when the active mode's key pair is missing", async () => {
    delete process.env.RAZORPAY_TEST_KEY_ID;
    await expect(
      razorpay.createOrder({ orderId: "x", amountMinor: 100, currency: "INR", userId: "u" })
    ).rejects.toMatchObject({ status: 503 });
    expect(ordersCreate).not.toHaveBeenCalled();
  });

  it("returns the mode the order was actually created under, for the caller to pin", async () => {
    ordersCreate.mockResolvedValueOnce({ id: "order_1" });
    const result = await razorpay.createOrder({
      orderId: "x",
      amountMinor: 100,
      currency: "INR",
      userId: "u",
    });
    expect(result.mode).toBe("test");
  });
});

describe("mode-pinning — verify/refund must use the order's OWN mode, not whatever is active now", () => {
  beforeEach(() => {
    process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_abc";
    process.env.RAZORPAY_TEST_KEY_SECRET = "test_secret";
    process.env.RAZORPAY_LIVE_KEY_ID = "rzp_live_abc";
    process.env.RAZORPAY_LIVE_KEY_SECRET = "live_secret";
  });

  it("verifyPayment checks against the given mode's secret, ignoring the currently active mode", async () => {
    await razorpay.setMode("test", null); // active mode is "test"

    const sign = (secret) =>
      crypto.createHmac("sha256", secret).update("order_1|pay_1").digest("hex");

    // Signed with the LIVE secret, and explicitly verified as mode "live" — must pass even
    // though "test" is the currently active mode.
    const validAsLive = await razorpay.verifyPayment({
      providerOrderId: "order_1",
      providerPaymentId: "pay_1",
      signature: sign("live_secret"),
      mode: "live",
    });
    expect(validAsLive).toBe(true);

    // The same signature checked as mode "test" must fail — it was never signed with the
    // test secret, proving the active mode was NOT silently substituted.
    const invalidAsTest = await razorpay.verifyPayment({
      providerOrderId: "order_1",
      providerPaymentId: "pay_1",
      signature: sign("live_secret"),
      mode: "test",
    });
    expect(invalidAsTest).toBe(false);
  });

  it("refundPayment constructs its SDK client from the given mode's key pair, not the active one", async () => {
    await razorpay.setMode("test", null); // active mode is "test"
    paymentsRefund.mockResolvedValue({ id: "rfnd_1" });

    await razorpay.refundPayment({ providerPaymentId: "pay_1", amountMinor: 100, mode: "live" });

    expect(constructorCalls).toContainEqual({ key_id: "rzp_live_abc", key_secret: "live_secret" });
    expect(constructorCalls).not.toContainEqual({ key_id: "rzp_test_abc", key_secret: "test_secret" });
  });

  it("refundPayment 503s if the order's own mode is no longer configured", async () => {
    delete process.env.RAZORPAY_LIVE_KEY_ID;
    delete process.env.RAZORPAY_LIVE_KEY_SECRET;

    await expect(
      razorpay.refundPayment({ providerPaymentId: "pay_1", amountMinor: 100, mode: "live" })
    ).rejects.toMatchObject({ status: 503 });
    expect(paymentsRefund).not.toHaveBeenCalled();
  });
});

describe("refundPayment", () => {
  beforeEach(() => {
    process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_abc";
    process.env.RAZORPAY_TEST_KEY_SECRET = "test_secret";
  });

  it("calls the SDK refund endpoint and returns the refund id", async () => {
    paymentsRefund.mockResolvedValueOnce({ id: "rfnd_1" });
    const result = await razorpay.refundPayment({ providerPaymentId: "pay_1", amountMinor: 9900 });
    expect(result).toEqual({ refundId: "rfnd_1" });
    expect(paymentsRefund).toHaveBeenCalledWith("pay_1", { amount: 9900 });
  });

  it("wraps an SDK failure as a 502", async () => {
    paymentsRefund.mockRejectedValueOnce(new Error("boom"));
    await expect(
      razorpay.refundPayment({ providerPaymentId: "pay_1", amountMinor: 100 })
    ).rejects.toMatchObject({ status: 502 });
  });

  it("400s without a providerPaymentId", async () => {
    await expect(razorpay.refundPayment({ amountMinor: 100 })).rejects.toMatchObject({ status: 400 });
    expect(paymentsRefund).not.toHaveBeenCalled();
  });
});

describe("verifyPayment — Razorpay Checkout's client-side signature", () => {
  beforeEach(() => {
    process.env.RAZORPAY_TEST_KEY_ID = "rzp_test_abc";
    process.env.RAZORPAY_TEST_KEY_SECRET = "test_secret";
  });

  const sign = (orderId, paymentId, secret = "test_secret") =>
    crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

  it("accepts a correctly signed payment", async () => {
    const valid = await razorpay.verifyPayment({
      providerOrderId: "order_1",
      providerPaymentId: "pay_1",
      signature: sign("order_1", "pay_1"),
    });
    expect(valid).toBe(true);
  });

  it("rejects a signature made with the wrong secret", async () => {
    const valid = await razorpay.verifyPayment({
      providerOrderId: "order_1",
      providerPaymentId: "pay_1",
      signature: sign("order_1", "pay_1", "attacker_secret"),
    });
    expect(valid).toBe(false);
  });

  it("rejects a valid signature replayed against a different payment id", async () => {
    const valid = await razorpay.verifyPayment({
      providerOrderId: "order_1",
      providerPaymentId: "pay_2",
      signature: sign("order_1", "pay_1"),
    });
    expect(valid).toBe(false);
  });

  it("returns false rather than throwing on missing fields", async () => {
    expect(await razorpay.verifyPayment({})).toBe(false);
  });
});

describe("parseWebhook — X-Razorpay-Signature verification", () => {
  const secret = "whsec_test_1234";

  beforeEach(() => {
    process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  });

  const sign = (rawBody, s = secret) => crypto.createHmac("sha256", s).update(rawBody).digest("hex");
  const bodyOf = (obj) => Buffer.from(JSON.stringify(obj));

  const capturedEvent = {
    event: "payment.captured",
    payload: { payment: { entity: { id: "pay_1", order_id: "order_1" } } },
  };

  it("accepts a validly signed payment.captured event as paid", async () => {
    const rawBody = bodyOf(capturedEvent);
    const result = await razorpay.parseWebhook({
      rawBody,
      headers: { "x-razorpay-signature": sign(rawBody) },
    });
    expect(result).toEqual({ providerOrderId: "order_1", providerPaymentId: "pay_1", status: "paid" });
  });

  it("rejects a body tampered after signing, even with the original signature attached", async () => {
    const original = bodyOf(capturedEvent);
    const originalSignature = sign(original);
    const tampered = bodyOf({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_1", order_id: "order_ATTACKER_CONTROLLED" } } },
    });

    await expect(
      razorpay.parseWebhook({ rawBody: tampered, headers: { "x-razorpay-signature": originalSignature } })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a missing signature header", async () => {
    const rawBody = bodyOf(capturedEvent);
    await expect(razorpay.parseWebhook({ rawBody, headers: {} })).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an empty body", async () => {
    await expect(
      razorpay.parseWebhook({ rawBody: Buffer.alloc(0), headers: { "x-razorpay-signature": "whatever" } })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("503s if RAZORPAY_WEBHOOK_SECRET is not configured", async () => {
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    const rawBody = bodyOf(capturedEvent);
    await expect(
      razorpay.parseWebhook({ rawBody, headers: { "x-razorpay-signature": sign(rawBody) } })
    ).rejects.toMatchObject({ status: 503 });
  });

  it("maps payment.failed to a failed status with a reason", async () => {
    const payload = {
      event: "payment.failed",
      payload: {
        payment: { entity: { id: "pay_2", order_id: "order_2", error_description: "card declined" } },
      },
    };
    const rawBody = bodyOf(payload);
    const result = await razorpay.parseWebhook({
      rawBody,
      headers: { "x-razorpay-signature": sign(rawBody) },
    });
    expect(result).toEqual({
      providerOrderId: "order_2",
      providerPaymentId: "pay_2",
      status: "failed",
      failureReason: "card declined",
    });
  });

  it("ignores an unrelated, validly-signed event rather than crediting anything", async () => {
    const payload = {
      event: "refund.processed",
      payload: { payment: { entity: { id: "pay_3", order_id: "order_3" } } },
    };
    const rawBody = bodyOf(payload);
    const result = await razorpay.parseWebhook({
      rawBody,
      headers: { "x-razorpay-signature": sign(rawBody) },
    });
    expect(result.status).toBe("ignored");
  });
});

describe("fetchPaidPayment — asking Razorpay whether an order was paid", () => {
  const lookup = (overrides = {}) =>
    razorpay.fetchPaidPayment({
      providerOrderId: "order_1",
      amountMinor: 9900,
      currency: "INR",
      mode: "live",
      ...overrides,
    });

  beforeEach(() => {
    process.env.RAZORPAY_LIVE_KEY_ID = "rzp_live_x";
    process.env.RAZORPAY_LIVE_KEY_SECRET = "live_secret";
  });

  it("returns the captured payment even after an earlier failed attempt, using the order's mode keys", async () => {
    ordersFetchPayments.mockResolvedValueOnce({
      items: [
        { id: "pay_failed", status: "failed", amount: 9900 },
        { id: "pay_ok", status: "captured", amount: 9900 },
      ],
    });
    expect(await lookup()).toBe("pay_ok");
    expect(ordersFetchPayments).toHaveBeenCalledWith("order_1");
    expect(constructorCalls[0]).toEqual({ key_id: "rzp_live_x", key_secret: "live_secret" });
    expect(paymentsCapture).not.toHaveBeenCalled();
  });

  it("captures an authorized payment of the full amount, then returns it", async () => {
    ordersFetchPayments.mockResolvedValueOnce({ items: [{ id: "pay_auth", status: "authorized", amount: 9900 }] });
    paymentsCapture.mockResolvedValueOnce({ id: "pay_auth", status: "captured" });
    expect(await lookup()).toBe("pay_auth");
    expect(paymentsCapture).toHaveBeenCalledWith("pay_auth", 9900, "INR");
  });

  it("does not capture an authorized payment for a different amount", async () => {
    ordersFetchPayments.mockResolvedValueOnce({ items: [{ id: "pay_auth", status: "authorized", amount: 100 }] });
    expect(await lookup()).toBeNull();
    expect(paymentsCapture).not.toHaveBeenCalled();
  });

  it("returns null when a capture attempt fails", async () => {
    ordersFetchPayments.mockResolvedValueOnce({ items: [{ id: "pay_auth", status: "authorized", amount: 9900 }] });
    paymentsCapture.mockRejectedValueOnce(new Error("already captured"));
    expect(await lookup()).toBeNull();
  });

  it("returns null when only failed attempts exist", async () => {
    ordersFetchPayments.mockResolvedValueOnce({ items: [{ id: "pay_failed", status: "failed", amount: 9900 }] });
    expect(await lookup()).toBeNull();
  });

  it("502s when Razorpay cannot be reached", async () => {
    ordersFetchPayments.mockRejectedValueOnce(new Error("ECONNRESET"));
    await expect(lookup()).rejects.toMatchObject({ status: 502 });
  });
});
