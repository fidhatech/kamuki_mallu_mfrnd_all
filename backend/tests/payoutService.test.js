import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import mongoose from "mongoose";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";
import Wallet from "../src/models/Wallet.js";
import WithdrawalRequest from "../src/models/WithdrawalRequest.js";
import PayoutMethod from "../src/models/PayoutMethod.js";
import PayoutPolicy from "../src/models/PayoutPolicy.js";
import PayoutSetting from "../src/models/PayoutSetting.js";
import {
  createRequest,
  reject,
  send,
  applyTerminalOutcome,
  markManualPaid,
} from "../src/services/payoutService.js";

beforeAll(async () => connectTestReplSet());
afterEach(async () => clearTestReplSet());
afterAll(async () => closeTestReplSet());

async function seed() {
  const userId = new mongoose.Types.ObjectId();
  await Wallet.create({ userId, balance: 1000 });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feePercent: 0 });
  await PayoutSetting.create({ provider: "manual" });
  const method = await PayoutMethod.create({
    userId,
    type: "upi",
    label: "creator@bank",
    detailsSealed: "v1:x:y:z",
    verified: true,
    provider: "manual",
  });
  return { userId, method };
}

describe("payoutService.createRequest", () => {
  it("rejects below the policy minimum", async () => {
    const { userId, method } = await seed();
    await expect(createRequest(userId, { credits: 50, payoutMethodId: method.id })).rejects.toMatchObject({
      status: 400,
    });
  });

  it("402s on insufficient balance and leaves no request row", async () => {
    const { userId, method } = await seed();
    await expect(createRequest(userId, { credits: 5000, payoutMethodId: method.id })).rejects.toMatchObject({
      status: 402,
    });
    expect(await WithdrawalRequest.countDocuments({ userId })).toBe(0);
  });

  it("409s against an unverified method", async () => {
    const { userId } = await seed();
    const unverified = await PayoutMethod.create({
      userId,
      type: "upi",
      label: "x@y",
      detailsSealed: "v1:x:y:z",
      verified: false,
      provider: "manual",
    });
    await expect(createRequest(userId, { credits: 100, payoutMethodId: unverified.id })).rejects.toMatchObject({
      status: 409,
    });
  });

  it("debits the wallet and holds the credits", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    expect(req.status).toBe("pending");
    expect(req.amountMinor).toBe(10000);
    const wallet = await Wallet.findOne({ userId });
    expect(wallet.balance).toBe(900);
  });
  it("pays out at an 'N coins = ₹X' rate, rounded to the paisa", async () => {
    const { userId, method } = await seed();
    // 1200 coins = ₹50, so 100 coins = ₹4.1666… → ₹4.17.
    await PayoutPolicy.updateOne({}, { payoutRate: { credits: 1200, amountMinor: 5000 } });
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    expect(req.amountMinor).toBe(417);
  });

  it("takes the fee as a percent of the withdrawal's value", async () => {
    const { userId, method } = await seed();
    await PayoutPolicy.updateOne({}, { feePercent: 2.5 });
    // 100 coins × ₹1 = ₹100, less 2.5% = ₹97.50. The coins debited are unchanged.
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    expect(req.amountMinor).toBe(9750);
    expect((await Wallet.findOne({ userId })).balance).toBe(900);
  });
});

describe("payoutService.reject", () => {
  it("requires a non-empty reason", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    await expect(reject(req.id, "admin1", "")).rejects.toMatchObject({ status: 400 });
    await expect(reject(req.id, "admin1", "   ")).rejects.toMatchObject({ status: 400 });
  });

  it("refunds the hold exactly once even if retried", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });

    await reject(req.id, "admin1", "bad account");
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);

    await expect(reject(req.id, "admin1", "bad account")).rejects.toMatchObject({ status: 409 });
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);
  });
});

describe("payoutService.send / markManualPaid (manual provider)", () => {
  it("moves pending to processing, then settles via markManualPaid", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });

    const sent = await send(req.id, "admin1");
    expect(sent.status).toBe("processing");

    const paid = await markManualPaid(req.id, "admin1");
    expect(paid.status).toBe("paid");
    expect(paid.settledAt).toBeTruthy();
    // Paid does not refund — the hold represents genuinely spent credits.
    expect((await Wallet.findOne({ userId })).balance).toBe(900);
  });

  it("409s markManualPaid against a request that isn't processing", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    await expect(markManualPaid(req.id, "admin1")).rejects.toMatchObject({ status: 409 });
  });

  it("a second concurrent send on the same request is a no-op, not a double transition", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });

    const results = await Promise.allSettled([send(req.id, "admin1"), send(req.id, "admin1")]);
    const outcomes = results.map((r) => (r.status === "fulfilled" ? r.value.status : r.reason.status));
    expect(outcomes.filter((s) => s === "processing")).toHaveLength(1);
    expect(outcomes.filter((s) => s === 409)).toHaveLength(1);
  });
});

describe("payoutService.applyTerminalOutcome", () => {
  it("refunds on failed and is idempotent against a replay", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    await send(req.id, "admin1");

    const first = await applyTerminalOutcome(req.id, {
      status: "failed",
      providerPayoutId: null,
      failureReason: "insufficient funds",
    });
    expect(first.credited).toBe(true);
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);

    const second = await applyTerminalOutcome(req.id, {
      status: "failed",
      providerPayoutId: null,
      failureReason: "insufficient funds",
    });
    expect(second.credited).toBe(false);
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);
  });

  it("maps processed to paid with no wallet movement", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    await send(req.id, "admin1");

    const result = await applyTerminalOutcome(req.id, { status: "processed", providerPayoutId: "pout_1" });
    expect(result.request.status).toBe("paid");
    expect((await Wallet.findOne({ userId })).balance).toBe(900);
  });

  it("maps reversed to failed and refunds", async () => {
    const { userId, method } = await seed();
    const req = await createRequest(userId, { credits: 100, payoutMethodId: method.id });
    await send(req.id, "admin1");

    const result = await applyTerminalOutcome(req.id, {
      status: "reversed",
      providerPayoutId: "pout_1",
      failureReason: "bank reversed",
    });
    expect(result.request.status).toBe("failed");
    expect((await Wallet.findOne({ userId })).balance).toBe(1000);
  });
});
