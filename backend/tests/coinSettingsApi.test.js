import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { createApp } from "../src/app.js";
import User from "../src/models/User.js";
import PaymentOrder from "../src/models/PaymentOrder.js";
import { hashPassword, provisionUser, signToken } from "../src/services/authService.js";

// What a coin is worth is one admin-set value: packs are priced from it and withdrawals pay
// out at it. Edits reach the app and the order path at once, and never touch a placed order.

const app = createApp();
let phoneSeq = 0;
const uniquePhone = () => `+9188${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;
let adminToken;
let userToken;

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

beforeAll(connectTestDb);
beforeEach(async () => {
  delete process.env.TOPUP_PROVIDER;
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
afterEach(clearTestDb);
afterAll(closeTestDb);

describe("coin value and packs", () => {
  const saveCoins = (body) => asAdmin(request(app).patch("/api/admin/coins")).send(body);

  it("prices every pack at the coin value, ₹1 a coin by default", async () => {
    const res = await asAdmin(request(app).get("/api/admin/coins"));
    expect(res.status).toBe(200);
    expect(res.body.coinValueMinor).toBe(100);
    expect(res.body.packages[0]).toEqual({ id: "starter", credits: 100, amountMinor: 10000, currency: "INR" });
  });

  it("one coin value drives the app's packs, new orders and withdrawals; old orders keep theirs", async () => {
    const before = await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "starter" });
    expect(before.status).toBe(201);

    const res = await saveCoins({ coinValueMinor: 500, packages: [{ id: "starter", credits: 100 }, { credits: 250 }] });
    expect(res.status).toBe(200);
    expect(res.body.packages).toEqual([
      { id: "starter", credits: 100, amountMinor: 50000, currency: "INR" },
      { id: "pack-250", credits: 250, amountMinor: 125000, currency: "INR" },
    ]);

    const list = await asUser(request(app).get("/api/wallet/topup/packages"));
    expect(list.body.packages.map((p) => [p.id, p.amountMinor])).toEqual([["starter", 50000], ["pack-250", 125000]]);

    const after = await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "pack-250" });
    expect(after.body.amountMinor).toBe(125000);
    expect((await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "mega" })).status).toBe(400);
    expect((await PaymentOrder.findById(before.body.id)).amountMinor).toBe(10000);

    // Withdrawals pay out at the same rate.
    const policy = await asAdmin(request(app).get("/api/admin/payout-policy"));
    expect(policy.body.creditToMinor).toBe(500);
  });

  it("rejects bad input, a pack under ₹1, setting the rate via payout-policy, and non-admins", async () => {
    expect((await saveCoins({})).status).toBe(400);
    expect((await saveCoins({ coinValueMinor: 0 })).status).toBe(400);
    expect((await saveCoins({ coinValueMinor: 2.5 })).status).toBe(400);
    expect((await saveCoins({ packages: [] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ credits: 0 }] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ id: "Bad Id", credits: 10 }] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ id: "a", credits: 10 }, { id: "a", credits: 20 }] })).status).toBe(400);
    // 10 coins at 5 paise = ₹0.50.
    expect((await saveCoins({ coinValueMinor: 5, packages: [{ credits: 10 }] })).status).toBe(400);
    expect(
      (await asAdmin(request(app).patch("/api/admin/payout-policy")).send({ creditToMinor: 300 })).status
    ).toBe(400);
    const res = await asUser(request(app).patch("/api/admin/coins")).send({ coinValueMinor: 100 });
    expect(res.status).toBe(403);
  });
});
