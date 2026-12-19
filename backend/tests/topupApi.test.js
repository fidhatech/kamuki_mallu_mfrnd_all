import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { createApp } from "../src/app.js";
import PaymentOrder from "../src/models/PaymentOrder.js";
import Wallet from "../src/models/Wallet.js";
import WalletTransaction from "../src/models/WalletTransaction.js";
import { provisionUser, signToken } from "../src/services/authService.js";

const app = createApp();
const BASE = "/api/wallet/topup";

let phoneSeq = 0;
const uniquePhone = () => `+9187${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;

beforeAll(async () => {
  await connectTestDb();
  await PaymentOrder.syncIndexes();
});

beforeEach(async () => {
  delete process.env.TOPUP_PROVIDER;
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const order = (packageId = "starter") =>
  asUser(request(app).post(`${BASE}/order`)).send({ packageId });
const webhook = (body) => request(app).post(`${BASE}/webhook`).send(body);

describe("GET /api/wallet/topup/packages", () => {
  it("lists the credit packs and the active provider", async () => {
    const res = await asUser(request(app).get(`${BASE}/packages`));

    expect(res.status).toBe(200);
    expect(res.body.provider).toBe("dev");
    expect(res.body.packages.length).toBeGreaterThan(0);
    expect(res.body.packages[0]).toMatchObject({
      id: expect.any(String),
      credits: expect.any(Number),
      amountMinor: expect.any(Number),
      currency: "INR",
    });
  });

  it("401s without a token", async () => {
    expect((await request(app).get(`${BASE}/packages`)).status).toBe(401);
  });
});

describe("POST /api/wallet/topup/order", () => {
  it("creates an order and credits nothing yet", async () => {
    const res = await order();

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("created");
    expect(res.body.credits).toBe(100);
    expect(res.body.providerOrderId).toContain("dev_");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(0);
  });

  it("400s on a missing or unknown package", async () => {
    expect((await asUser(request(app).post(`${BASE}/order`)).send({})).status).toBe(400);
    expect((await order("free-money")).status).toBe(400);
  });

  it("503s when the configured provider name is not registered at all", async () => {
    process.env.TOPUP_PROVIDER = "stripe";
    const res = await order();
    expect(res.status).toBe(503);
  });

  it("503s when razorpay is registered but has no key pair configured in this environment", async () => {
    // No RAZORPAY_TEST_KEY_ID/SECRET is set for this test process, so the real razorpay.js
    // adapter (not mocked here) refuses before ever attempting a network call — see
    // razorpayProvider.test.js / razorpayTopupApi.test.js for the fully-configured paths.
    process.env.TOPUP_PROVIDER = "razorpay";
    const res = await order();
    expect(res.status).toBe(503);
  });
});

describe("POST /api/wallet/topup/webhook", () => {
  it("credits the wallet once the provider confirms payment", async () => {
    const created = await order();

    const res = await webhook({ providerOrderId: created.body.providerOrderId });

    expect(res.status).toBe(200);
    expect(res.body.credited).toBe(true);
    expect(res.body.order.status).toBe("paid");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);

    const ledger = await WalletTransaction.findOne({ userId: user._id, type: "topup" });
    expect(ledger.amount).toBe(100);
    expect(ledger.reference).toBe(created.body.id);
  });

  it("never double-credits a replayed webhook", async () => {
    const created = await order();

    await webhook({ providerOrderId: created.body.providerOrderId });
    const replay = await webhook({ providerOrderId: created.body.providerOrderId });

    expect(replay.status).toBe(200);
    expect(replay.body.credited).toBe(false);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
    expect(await WalletTransaction.countDocuments({ type: "topup" })).toBe(1);
  });

  it("credits exactly once even when the same webhook arrives concurrently", async () => {
    const created = await order();

    const results = await Promise.all(
      Array.from({ length: 5 }, () => webhook({ providerOrderId: created.body.providerOrderId }))
    );

    expect(results.filter((r) => r.body.credited)).toHaveLength(1);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(100);
  });

  it("records a failure without crediting", async () => {
    const created = await order();

    const res = await webhook({
      providerOrderId: created.body.providerOrderId,
      status: "failed",
      failureReason: "card declined",
    });

    expect(res.body.credited).toBe(false);
    expect(res.body.order.status).toBe("failed");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(0);
  });

  // One provider order can take several attempts: a declined first try reports failed, and a
  // successful retry on the same order reports paid afterwards. The money moved, so it credits.
  it("credits a paid callback that follows a failed attempt, exactly once", async () => {
    const created = await order();
    await webhook({ providerOrderId: created.body.providerOrderId, status: "failed" });

    const res = await webhook({ providerOrderId: created.body.providerOrderId });
    const again = await webhook({ providerOrderId: created.body.providerOrderId });

    expect(res.body.credited).toBe(true);
    expect(res.body.order.status).toBe("paid");
    expect(again.body.credited).toBe(false);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(created.body.credits);
  });

  it("404s an unknown order and 400s a malformed callback", async () => {
    expect((await webhook({ providerOrderId: "dev_nope" })).status).toBe(404);
    expect((await webhook({})).status).toBe(400);
    expect(
      (await webhook({ providerOrderId: "dev_x", status: "definitely-paid" })).status
    ).toBe(400);
  });

  it("needs no user token — the caller is the provider", async () => {
    const created = await order();
    const res = await request(app)
      .post(`${BASE}/webhook`)
      .send({ providerOrderId: created.body.providerOrderId });
    expect(res.status).toBe(200);
  });
});

describe("the dev provider refuses to run in production", () => {
  afterEach(() => {
    process.env.NODE_ENV = "test";
  });

  it("503s on order creation and on the webhook", async () => {
    const created = await order();
    process.env.NODE_ENV = "production";

    expect((await order()).status).toBe(503);
    expect(
      (await webhook({ providerOrderId: created.body.providerOrderId })).status
    ).toBe(503);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(0);
  });
});

describe("GET /api/wallet/topup/orders", () => {
  it("lists the caller's orders newest first with a cursor", async () => {
    await order("starter");
    await order("regular");
    await order("premium");

    const page1 = await asUser(request(app).get(`${BASE}/orders?limit=2`));
    expect(page1.body.orders).toHaveLength(2);

    const page2 = await asUser(
      request(app).get(`${BASE}/orders?limit=2&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.orders).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("never shows another user's orders", async () => {
    await order();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });

    const res = await request(app)
      .get(`${BASE}/orders`)
      .set("Authorization", `Bearer ${signToken({ id: stranger._id, role: "user" })}`);
    expect(res.body.orders).toEqual([]);
  });
});
