import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import mongoose from "mongoose";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

const { createApp } = await import("../src/app.js");
const { default: PayoutSetting } = await import("../src/models/PayoutSetting.js");
const { default: PayoutPolicy } = await import("../src/models/PayoutPolicy.js");
const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: User } = await import("../src/models/User.js");
const { provisionUser, signToken, hashPassword } = await import("../src/services/authService.js");

const app = createApp();
const ADMIN_BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let creator;
let creatorToken;

beforeAll(async () => connectTestReplSet());

beforeEach(async () => {
  const admin = await User.create({
    email: `admin-${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });

  creator = await provisionUser({ phone: uniquePhone(), name: "Creator", role: "service_provider" });
  creatorToken = signToken({ id: creator._id, role: "service_provider" });

  await PayoutSetting.create({ provider: "manual" });
  await PayoutPolicy.create({ minimumCredits: 100, creditToMinor: 100, feePercent: 0 });
});

afterEach(async () => clearTestReplSet());
afterAll(async () => closeTestReplSet());

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);

const seedPendingRequest = async (credits = 200) => {
  // Simulates the state createRequest() leaves behind: the wallet already reflects the hold
  // (debited), so a reject's refund should bring it back to the pre-request balance.
  await Wallet.updateOne({ userId: creator._id }, { $set: { balance: 1000 - credits } });
  return WithdrawalRequest.create({
    userId: creator._id,
    credits,
    amountMinor: credits * 100,
    currency: "INR",
    payoutMethodId: new mongoose.Types.ObjectId(),
    payoutMethodLabel: "test@bank",
    provider: "manual",
    status: "pending",
    idempotencyKey: `test-key-${credits}-${Date.now()}`,
  });
};

describe("GET /api/admin/withdrawals", () => {
  it("lists pending requests across creators", async () => {
    await seedPendingRequest();
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/withdrawals?status=pending`));
    expect(res.status).toBe(200);
    expect(res.body.withdrawals).toHaveLength(1);
  });

  it("400s on an unknown status filter", async () => {
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/withdrawals?status=bogus`));
    expect(res.status).toBe(400);
  });

  it("403s for a non-admin", async () => {
    const res = await asCreator(request(app).get(`${ADMIN_BASE}/withdrawals`));
    expect(res.status).toBe(403);
  });
});

describe("POST /api/admin/withdrawals/:id/send + /mark-paid", () => {
  it("sends then marks paid, in order", async () => {
    const req = await seedPendingRequest();

    const sendRes = await asAdmin(request(app).post(`${ADMIN_BASE}/withdrawals/${req._id}/send`));
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.status).toBe("processing");

    const paidRes = await asAdmin(request(app).post(`${ADMIN_BASE}/withdrawals/${req._id}/mark-paid`));
    expect(paidRes.status).toBe(200);
    expect(paidRes.body.status).toBe("paid");
  });

  it("409s mark-paid before send", async () => {
    const req = await seedPendingRequest();
    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/withdrawals/${req._id}/mark-paid`));
    expect(res.status).toBe(409);
  });
});

describe("POST /api/admin/withdrawals/:id/reject", () => {
  it("rejects a pending request with a reason and audit-logs it", async () => {
    const req = await seedPendingRequest();
    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/withdrawals/${req._id}/reject`)).send({
      reason: "suspicious account",
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("rejected");
    expect((await Wallet.findOne({ userId: creator._id })).balance).toBe(1000);

    const logs = await asAdmin(
      request(app).get(`${ADMIN_BASE}/audit-logs`).query({ action: "admin_payout_reject" })
    );
    expect(logs.body.logs?.length ?? logs.body.length ?? 0).toBeGreaterThan(0);
  });

  it("400s an empty reason", async () => {
    const req = await seedPendingRequest();
    const res = await asAdmin(request(app).post(`${ADMIN_BASE}/withdrawals/${req._id}/reject`)).send({ reason: "" });
    expect(res.status).toBe(400);
  });
});

describe("GET/PATCH /api/admin/payout-settings", () => {
  it("reports manual as active with razorpayx unavailable (unconfigured)", async () => {
    const res = await asAdmin(request(app).get(`${ADMIN_BASE}/payout-settings`));
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe("manual");
    expect(res.body.availableProviders).toEqual(["manual"]);
  });

  it("422s switching to razorpayx when unconfigured", async () => {
    const res = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-settings`)).send({ provider: "razorpayx" });
    expect(res.status).toBe(422);
  });

  it("400s without a provider", async () => {
    const res = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-settings`)).send({});
    expect(res.status).toBe(400);
  });
});

describe("GET/PATCH /api/admin/payout-policy", () => {
  it("updates the minimum and rejects a negative value", async () => {
    const ok = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({ minimumCredits: 250 });
    expect(ok.status).toBe(200);
    expect(ok.body.minimumCredits).toBe(250);

    const bad = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({ feePercent: -1 });
    expect(bad.status).toBe(400);
    for (const fee of [100.5, 2.555, "2"]) {
      expect((await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({ feePercent: fee })).status).toBe(400);
    }
    const rate = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({
      payoutRate: { credits: 1200, amountMinor: 5000 },
    });
    expect(rate.status).toBe(200);
    expect(rate.body).toMatchObject({ payoutRate: { credits: 1200, amountMinor: 5000 }, creditToMinor: 4 });
    for (const bad of [{ credits: 0, amountMinor: 100 }, { credits: 10, amountMinor: -1 }, 5]) {
      expect((await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({ payoutRate: bad })).status).toBe(400);
    }

    const pct = await asAdmin(request(app).patch(`${ADMIN_BASE}/payout-policy`)).send({ feePercent: 2.5 });
    expect(pct.status).toBe(200);
    expect(pct.body.feePercent).toBe(2.5);
  });
});
