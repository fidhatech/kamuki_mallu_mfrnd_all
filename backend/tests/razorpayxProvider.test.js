import { describe, it, expect, beforeEach } from "@jest/globals";
import crypto from "node:crypto";

process.env.RAZORPAYX_WEBHOOK_SECRET = "test-webhook-secret";

const razorpayx = await import("../src/services/payout/providers/razorpayx.js");

const sign = (body, secret) => crypto.createHmac("sha256", secret).update(body).digest("hex");

describe("razorpayx provider — webhook signature verification", () => {
  it("accepts a correctly signed payout.processed event", async () => {
    const body = JSON.stringify({
      event: "payout.processed",
      payload: { payout: { entity: { id: "pout_test123", status: "processed" } } },
    });
    const rawBody = Buffer.from(body);
    const signature = sign(rawBody, "test-webhook-secret");
    const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
    expect(result).toEqual({ providerPayoutId: "pout_test123", status: "processed", failureReason: null });
  });

  it("rejects a bad signature", async () => {
    const rawBody = Buffer.from(JSON.stringify({ event: "payout.processed", payload: {} }));
    await expect(
      razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": "not-the-right-one" } })
    ).rejects.toThrow(/invalid webhook signature/);
  });

  it("maps payout.failed with a status_details reason", async () => {
    const body = JSON.stringify({
      event: "payout.failed",
      payload: {
        payout: { entity: { id: "pout_test456", status: "failed", status_details: { reason: "bank_account_closed" } } },
      },
    });
    const rawBody = Buffer.from(body);
    const signature = sign(rawBody, "test-webhook-secret");
    const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
    expect(result).toEqual({ providerPayoutId: "pout_test456", status: "failed", failureReason: "bank_account_closed" });
  });

  it("maps payout.reversed the same shape as failed (both refund the hold upstream)", async () => {
    const body = JSON.stringify({
      event: "payout.reversed",
      payload: {
        payout: {
          entity: { id: "pout_test789", status: "reversed", status_details: { reason: "customer_bank_reversed" } },
        },
      },
    });
    const rawBody = Buffer.from(body);
    const signature = sign(rawBody, "test-webhook-secret");
    const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
    expect(result.status).toBe("reversed");
    expect(result.failureReason).toBe("customer_bank_reversed");
  });

  it("ignores an in-flight event without erroring", async () => {
    const body = JSON.stringify({
      event: "payout.queued",
      payload: { payout: { entity: { id: "pout_q1", status: "queued" } } },
    });
    const rawBody = Buffer.from(body);
    const signature = sign(rawBody, "test-webhook-secret");
    const result = await razorpayx.parseWebhook({ rawBody, headers: { "x-razorpay-signature": signature } });
    expect(result.status).toBe("ignored");
  });

  it("400s on a missing signature header", async () => {
    const rawBody = Buffer.from(JSON.stringify({ event: "payout.processed", payload: {} }));
    await expect(razorpayx.parseWebhook({ rawBody, headers: {} })).rejects.toMatchObject({ status: 400 });
  });
});

describe("razorpayx provider — configuration", () => {
  const ENV_KEYS = ["RAZORPAYX_KEY_ID", "RAZORPAYX_KEY_SECRET", "RAZORPAYX_ACCOUNT_NUMBER"];
  let saved;

  beforeEach(() => {
    saved = ENV_KEYS.map((k) => [k, process.env[k]]);
    ENV_KEYS.forEach((k) => delete process.env[k]);
  });

  afterEach(() => {
    saved.forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  });

  it("is not configured when the required env vars are missing", () => {
    expect(razorpayx.isConfigured()).toBe(false);
  });

  it("is configured once all three env vars are set", () => {
    process.env.RAZORPAYX_KEY_ID = "id";
    process.env.RAZORPAYX_KEY_SECRET = "secret";
    process.env.RAZORPAYX_ACCOUNT_NUMBER = "acc";
    expect(razorpayx.isConfigured()).toBe(true);
  });

  it("503s a send attempt when not configured", async () => {
    await expect(
      razorpayx.sendPayout({ withdrawalId: "w1", fundAccountId: "fa1", amountMinor: 100, currency: "INR", idempotencyKey: "k1" })
    ).rejects.toMatchObject({ status: 503 });
  });
});
