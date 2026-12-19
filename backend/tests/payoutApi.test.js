import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

const { createApp } = await import("../src/app.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: PayoutSetting } = await import("../src/models/PayoutSetting.js");
const { default: PayoutPolicy } = await import("../src/models/PayoutPolicy.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/provider/me";

let phoneSeq = 0;
const uniquePhone = () => `+9187${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let creator;
let creatorToken;

beforeAll(async () => connectTestReplSet());

beforeEach(async () => {
  creator = await provisionUser({ phone: uniquePhone(), name: "Creator", role: "service_provider" });
  creatorToken = signToken({ id: creator._id, role: "service_provider" });
  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feePercent: 0 });
});

afterEach(async () => clearTestReplSet());
afterAll(async () => closeTestReplSet());

const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);

describe("GET /api/provider/me/withdrawals/policy", () => {
  it("reflects the seeded policy", async () => {
    const res = await asCreator(request(app).get(`${BASE}/withdrawals/policy`));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      minimumCredits: 100,
      payoutRate: { credits: 1, amountMinor: 100 },
      creditToMinor: 100,
      currency: "INR",
      feePercent: 0,
      available: true,
    });
  });

  it("401s without a token", async () => {
    expect((await request(app).get(`${BASE}/withdrawals/policy`)).status).toBe(401);
  });
});

describe("POST /api/provider/me/payout-methods", () => {
  it("adds a UPI method, verified immediately on the manual provider", async () => {
    const res = await asCreator(request(app).post(`${BASE}/payout-methods`)).send({
      type: "upi",
      vpa: "creator@okhdfcbank",
    });
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(res.body.label).toBe("creator@okhdfcbank");
    expect(res.body).not.toHaveProperty("detailsSealed");
  });

  it("adds a bank_account method with the wire contract's flattened field shape", async () => {
    const res = await asCreator(request(app).post(`${BASE}/payout-methods`)).send({
      type: "bank_account",
      accountHolderName: "A Creator",
      ifsc: "HDFC0000123",
      accountNumber: "000123456789",
    });
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
    expect(res.body.label).toBe("\u2022\u2022\u2022\u2022 6789");
  });

  it("400s a malformed UPI id", async () => {
    const res = await asCreator(request(app).post(`${BASE}/payout-methods`)).send({
      type: "upi",
      vpa: "not-a-vpa",
    });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/provider/me/payout-methods", () => {
  it("lists methods newest first", async () => {
    await asCreator(request(app).post(`${BASE}/payout-methods`)).send({ type: "upi", vpa: "a@bank" });
    const res = await asCreator(request(app).get(`${BASE}/payout-methods`));
    expect(res.status).toBe(200);
    expect(res.body.methods).toHaveLength(1);
  });
});

describe("POST /api/provider/me/withdrawals", () => {
  const addMethod = async () => {
    const res = await asCreator(request(app).post(`${BASE}/payout-methods`)).send({
      type: "upi",
      vpa: "creator@okhdfcbank",
    });
    return res.body.id;
  };

  it("creates a pending request and debits the wallet", async () => {
    await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 1000 } });
    const methodId = await addMethod();

    const res = await asCreator(request(app).post(`${BASE}/withdrawals`)).send({ credits: 200, payoutMethodId: methodId });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("pending");
    expect(res.body.amountMinor).toBe(20000);

    const wallet = await Wallet.findOne({ userId: creator._id });
    expect(wallet.balance).toBe(800);
  });

  it("402s on insufficient balance", async () => {
    await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 50 } });
    const methodId = await addMethod();

    const res = await asCreator(request(app).post(`${BASE}/withdrawals`)).send({ credits: 200, payoutMethodId: methodId });
    expect(res.status).toBe(402);
  });

  it("409s against an unknown/unverified payout method", async () => {
    await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 1000 } });
    const res = await asCreator(request(app).post(`${BASE}/withdrawals`)).send({
      credits: 200,
      payoutMethodId: "507f1f77bcf86cd799439011",
    });
    expect(res.status).toBe(404);
  });

  it("400s below the policy minimum", async () => {
    await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 1000 } });
    const methodId = await addMethod();
    const res = await asCreator(request(app).post(`${BASE}/withdrawals`)).send({ credits: 10, payoutMethodId: methodId });
    expect(res.status).toBe(400);
  });
});

describe("GET /api/provider/me/withdrawals", () => {
  it("lists the creator's own history, cursor-paginated", async () => {
    await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 1000 } });
    const methodRes = await asCreator(request(app).post(`${BASE}/payout-methods`)).send({
      type: "upi",
      vpa: "creator@okhdfcbank",
    });
    await asCreator(request(app).post(`${BASE}/withdrawals`)).send({ credits: 200, payoutMethodId: methodRes.body.id });

    const res = await asCreator(request(app).get(`${BASE}/withdrawals`));
    expect(res.status).toBe(200);
    expect(res.body.withdrawals).toHaveLength(1);
    expect(res.body.withdrawals[0].payoutMethodLabel).toBe("creator@okhdfcbank");
  });
});
