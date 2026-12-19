import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import crypto from "node:crypto";
import mongoose from "mongoose";

process.env.RAZORPAYX_WEBHOOK_SECRET = "test-webhook-secret";
process.env.PAYOUT_PROVIDER = "razorpayx";
process.env.RAZORPAYX_KEY_ID = "test-id";
process.env.RAZORPAYX_KEY_SECRET = "test-secret";
process.env.RAZORPAYX_ACCOUNT_NUMBER = "test-account";

import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

const { createApp } = await import("../src/app.js");
const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
const { default: Wallet } = await import("../src/models/Wallet.js");

const app = createApp();

beforeAll(async () => connectTestReplSet());
afterEach(async () => clearTestReplSet());
afterAll(async () => closeTestReplSet());

function sign(body) {
  return crypto.createHmac("sha256", "test-webhook-secret").update(body).digest("hex");
}

describe("POST /api/webhooks/razorpayx/payouts", () => {
  it("a payout.failed webhook refunds the hold, and a replay is a no-op", async () => {
    const userId = new mongoose.Types.ObjectId();
    await Wallet.create({ userId, balance: 800 });
    await WithdrawalRequest.create({
      userId,
      credits: 200,
      amountMinor: 20000,
      currency: "INR",
      payoutMethodId: new mongoose.Types.ObjectId(),
      payoutMethodLabel: "x@y",
      provider: "razorpayx",
      status: "processing",
      providerPayoutId: "pout_webhooktest",
      idempotencyKey: "wh-test-1",
    });

    const body = JSON.stringify({
      event: "payout.failed",
      payload: {
        payout: { entity: { id: "pout_webhooktest", status: "failed", status_details: { reason: "insufficient funds" } } },
      },
    });
    const signature = sign(body);

    const first = await request(app)
      .post("/api/webhooks/razorpayx/payouts")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", signature)
      .send(body);
    expect(first.status).toBe(200);
    expect(first.body.credited).toBe(true);
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);

    const replay = await request(app)
      .post("/api/webhooks/razorpayx/payouts")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", signature)
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.credited).toBe(false);
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);
  });

  it("a payout.processed webhook settles paid, with no wallet movement", async () => {
    const userId = new mongoose.Types.ObjectId();
    await Wallet.create({ userId, balance: 800 });
    const req = await WithdrawalRequest.create({
      userId,
      credits: 200,
      amountMinor: 20000,
      currency: "INR",
      payoutMethodId: new mongoose.Types.ObjectId(),
      payoutMethodLabel: "x@y",
      provider: "razorpayx",
      status: "processing",
      providerPayoutId: "pout_processedtest",
      idempotencyKey: "wh-test-2",
    });

    const body = JSON.stringify({
      event: "payout.processed",
      payload: { payout: { entity: { id: "pout_processedtest", status: "processed" } } },
    });
    const signature = sign(body);

    const res = await request(app)
      .post("/api/webhooks/razorpayx/payouts")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", signature)
      .send(body);
    expect(res.status).toBe(200);

    const updated = await WithdrawalRequest.findById(req._id);
    expect(updated.status).toBe("paid");
    expect((await Wallet.findOne({ userId })).balance).toBe(800);
  });

  it("400s a badly signed webhook", async () => {
    const body = JSON.stringify({ event: "payout.processed", payload: {} });
    const res = await request(app)
      .post("/api/webhooks/razorpayx/payouts")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", "wrong")
      .send(body);
    expect(res.status).toBe(400);
  });

  it("acknowledges an event for an unknown payout id without erroring", async () => {
    const body = JSON.stringify({
      event: "payout.processed",
      payload: { payout: { entity: { id: "pout_unknown", status: "processed" } } },
    });
    const signature = sign(body);
    const res = await request(app)
      .post("/api/webhooks/razorpayx/payouts")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", signature)
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(false);
  });
});
