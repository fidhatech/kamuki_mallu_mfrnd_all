import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { createApp } from "../src/app.js";
import User from "../src/models/User.js";
import PaymentOrder from "../src/models/PaymentOrder.js";
import { hashPassword, provisionUser, signToken } from "../src/services/authService.js";

// What users pay for a coin and what creators are paid for one are two admin-set values:
// packs are priced from the first, withdrawals from the second, and the gap is the margin.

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

describe("purchase rate, withdrawal value and packs", () => {
  const saveCoins = (body) => asAdmin(request(app).patch("/api/admin/coins")).send(body);
  const setPayout = (body) => asAdmin(request(app).patch("/api/admin/payout-policy")).send(body);

  it("prices packs at the withdrawal value until an admin sets a rate", async () => {
    const res = await asAdmin(request(app).get("/api/admin/coins"));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      purchaseRate: { amountMinor: 100, credits: 1 },
      withdrawalRate: { credits: 1, amountMinor: 100 },
    });
    expect(res.body.packages[0]).toEqual({ id: "starter", credits: 100, amountMinor: 10000, customPrice: false, regularAmountMinor: 10000, currency: "INR" });
  });

  it("₹100 buys 1200 coins: packs priced at the ratio, rounded to the paisa", async () => {
    const res = await saveCoins({
      purchaseRate: { amountMinor: 10000, credits: 1200 },
      packages: [{ credits: 100 }, { credits: 1200 }, { credits: 3000 }],
    });
    expect(res.status).toBe(200);
    expect(res.body.purchaseRate).toEqual({ amountMinor: 10000, credits: 1200 });
    expect(res.body.packages.map((p) => [p.credits, p.amountMinor])).toEqual([
      [100, 833], // ₹8.33
      [1200, 10000], // ₹100
      [3000, 25000], // ₹250
    ]);
    const order = await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "pack-1200" });
    expect(order.body).toMatchObject({ credits: 1200, amountMinor: 10000 });
  });

  it("deal packs keep their own price; the rest follow the rate", async () => {
    // ₹100 buys 1200 as the base, but ₹199 buys 3600 and ₹499 buys 12000.
    const res = await saveCoins({
      purchaseRate: { amountMinor: 10000, credits: 1200 },
      packages: [
        { id: "base", credits: 1200 },
        { id: "deal-199", credits: 3600, amountMinor: 19900 },
        { id: "deal-499", credits: 12000, amountMinor: 49900 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.packages.map((p) => [p.id, p.credits, p.amountMinor, p.customPrice])).toEqual([
      ["base", 1200, 10000, false],
      ["deal-199", 3600, 19900, true],
      ["deal-499", 12000, 49900, true],
    ]);

    // A rate change re-prices only the pack without its own price.
    await saveCoins({ purchaseRate: { amountMinor: 20000, credits: 1200 } });
    const listed = await asUser(request(app).get("/api/wallet/topup/packages"));
    expect(listed.body.packages.map((p) => p.amountMinor)).toEqual([20000, 19900, 49900]);

    const order = await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "deal-199" });
    expect(order.body).toMatchObject({ credits: 3600, amountMinor: 19900 });
    // The app strikes through what 3600 coins cost at the rate (₹200 per 1200 now → ₹600).
    expect(listed.body.packages[1]).toMatchObject({ amountMinor: 19900, regularAmountMinor: 60000 });

    // A custom price under ₹1 or fractional is refused.
    expect((await saveCoins({ packages: [{ credits: 10, amountMinor: 99 }] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ credits: 10, amountMinor: 150.5 }] })).status).toBe(400);
  });

  it("each side moves only itself; orders already placed keep their price", async () => {
    const before = await asUser(request(app).post("/api/wallet/topup/order")).send({ packageId: "starter" });
    expect(before.status).toBe(201);

    await saveCoins({ purchaseRate: { amountMinor: 500, credits: 1 } });
    expect((await PaymentOrder.findById(before.body.id)).amountMinor).toBe(10000);
    expect((await asAdmin(request(app).get("/api/admin/payout-policy"))).body.creditToMinor).toBe(100);

    expect((await setPayout({ creditToMinor: 200 })).status).toBe(200);
    const coins = await asAdmin(request(app).get("/api/admin/coins"));
    expect(coins.body).toMatchObject({
      purchaseRate: { amountMinor: 500, credits: 1 },
      withdrawalRate: { credits: 1, amountMinor: 200 },
    });
    expect(coins.body.packages[0].amountMinor).toBe(50000);
  });

  it("reads a per-coin value saved before the ratio existed", async () => {
    const { default: TopupCatalog } = await import("../src/models/TopupCatalog.js");
    await TopupCatalog.create({ purchaseValueMinor: 300 });
    const res = await asAdmin(request(app).get("/api/admin/coins"));
    expect(res.body.purchaseRate).toEqual({ amountMinor: 300, credits: 1 });
    expect(res.body.packages[0].amountMinor).toBe(30000);
  });

  it("rejects bad input, a pack under ₹1, and non-admins", async () => {
    expect((await saveCoins({})).status).toBe(400);
    expect((await saveCoins({ purchaseRate: { amountMinor: 0, credits: 10 } })).status).toBe(400);
    expect((await saveCoins({ purchaseRate: { amountMinor: 100, credits: 2.5 } })).status).toBe(400);
    expect((await saveCoins({ purchaseRate: 500 })).status).toBe(400);
    expect((await saveCoins({ packages: [] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ credits: 0 }] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ id: "Bad Id", credits: 10 }] })).status).toBe(400);
    expect((await saveCoins({ packages: [{ id: "a", credits: 10 }, { id: "a", credits: 20 }] })).status).toBe(400);
    // ₹1 buys 100 coins, so a 10-coin pack would be ₹0.10.
    expect((await saveCoins({ purchaseRate: { amountMinor: 100, credits: 100 }, packages: [{ credits: 10 }] })).status).toBe(400);
    const res = await asUser(request(app).patch("/api/admin/coins")).send({ purchaseRate: { amountMinor: 100, credits: 1 } });
    expect(res.status).toBe(403);
  });
});
