import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import {
  connectTestReplSet,
  clearTestReplSet,
  closeTestReplSet,
} from "./helpers/testDbReplSet.js";

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { default: Block } = await import("../src/models/Block.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: WalletTransaction } = await import("../src/models/WalletTransaction.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");

const app = createApp();
const BASE = "/api/subscriptions";
const PRICE = 100;

let phoneSeq = 0;
const uniquePhone = () => `+9193${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;
let creator;
let creatorToken;

const makeCreator = async ({ price = PRICE, verification = "approved" } = {}) => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      "verification.state": verification,
      "pricing.subscriptionWeekly": price,
      displayName: "Aria",
    },
    { upsert: true }
  );
  return account;
};

beforeAll(async () => {
  await connectTestReplSet();
  await Subscription.syncIndexes();
});

beforeEach(async () => {
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
  await applyTransaction(user._id, "seed", 1000, "test");

  creator = await makeCreator();
  creatorToken = signToken({ id: creator._id, role: "service_provider" });
});

afterEach(async () => {
  await clearTestReplSet();
});

afterAll(async () => {
  await closeTestReplSet();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);
const subscribe = (creatorId = creator._id) =>
  asUser(request(app).post(BASE)).send({ creatorId: creatorId.toString() });

describe("POST /api/subscriptions", () => {
  it("debits the user, credits the creator, and starts a weekly period", async () => {
    const res = await subscribe();

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("active");
    expect(res.body.priceCredits).toBe(PRICE);
    expect(res.body.active).toBe(true);

    const days = (new Date(res.body.expiresAt) - new Date(res.body.startedAt)) / 86_400_000;
    expect(days).toBeCloseTo(7, 1);

    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(1000 - PRICE);
    expect((await Wallet.findOne({ userId: creator._id })).balance).toBe(PRICE);
  });

  it("writes a matched debit and credit to the ledger", async () => {
    const res = await subscribe();

    const debit = await WalletTransaction.findOne({
      userId: user._id,
      type: "subscription_debit",
    });
    const credit = await WalletTransaction.findOne({
      userId: creator._id,
      type: "subscription_credit",
    });

    expect(debit.amount).toBe(-PRICE);
    expect(credit.amount).toBe(PRICE);
    expect(debit.reference).toBe(res.body.id);
  });

  it("snapshots the price, so a later increase does not change what was bought", async () => {
    const res = await subscribe();
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: creator._id },
      { "pricing.subscriptionWeekly": 999 }
    );

    const fetched = await asUser(request(app).get(`${BASE}/${res.body.id}`));
    expect(fetched.body.priceCredits).toBe(PRICE);
  });

  it("bumps the creator's subscriber count", async () => {
    await subscribe();
    const profile = await ServiceProviderProfile.findOne({ userId: creator._id });
    expect(profile.stats.subscriberCount).toBe(1);
  });

  it("409s on a second subscription to the same creator, and charges nothing", async () => {
    await subscribe();
    const res = await subscribe();

    expect(res.status).toBe(409);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(1000 - PRICE);
    expect(await Subscription.countDocuments({ userId: user._id })).toBe(1);
  });

  it("402s when the wallet cannot cover the price, and creates nothing", async () => {
    const poor = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    const poorToken = signToken({ id: poor._id, role: "user" });

    const res = await request(app)
      .post(BASE)
      .set("Authorization", `Bearer ${poorToken}`)
      .send({ creatorId: creator._id.toString() });

    expect(res.status).toBe(402);
    expect(await Subscription.countDocuments()).toBe(0);
    expect(await WalletTransaction.countDocuments({ type: "subscription_credit" })).toBe(0);
  });

  it("allows a free subscription without touching the wallet", async () => {
    const free = await makeCreator({ price: 0 });
    const res = await subscribe(free._id);

    expect(res.status).toBe(201);
    expect(res.body.priceCredits).toBe(0);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(1000);
    expect(await WalletTransaction.countDocuments({ type: "subscription_debit" })).toBe(0);
  });

  it("404s for a creator who is not approved", async () => {
    const pending = await makeCreator({ verification: "pending" });
    const res = await subscribe(pending._id);
    expect(res.status).toBe(404);
  });

  it("403s when either party has blocked the other", async () => {
    await Block.create({ blockerId: creator._id, blockedId: user._id });
    expect((await subscribe()).status).toBe(403);

    await Block.deleteMany({});
    await Block.create({ blockerId: user._id, blockedId: creator._id });
    expect((await subscribe()).status).toBe(403);
  });

  it("400s on a missing or malformed creatorId", async () => {
    expect((await asUser(request(app).post(BASE)).send({})).status).toBe(400);
    expect((await asUser(request(app).post(BASE)).send({ creatorId: "nope" })).status).toBe(400);
  });

  it("403s a creator trying to subscribe at all — subscriptions are a user feature", async () => {
    const res = await asCreator(request(app).post(BASE)).send({
      creatorId: creator._id.toString(),
    });
    expect(res.status).toBe(403);
  });

  it("lets a user resubscribe once a previous subscription has lapsed", async () => {
    const first = await subscribe();
    // Lapsed at 3am; status is still "active" because no sweeper has run.
    await Subscription.findByIdAndUpdate(first.body.id, {
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await subscribe();

    expect(res.status).toBe(201);
    expect(await Subscription.countDocuments({ userId: user._id })).toBe(2);
    // The lapsed row is relabelled on the way past, so the partial unique index stays happy.
    expect((await Subscription.findById(first.body.id)).status).toBe("expired");
  });
});

describe("GET /api/subscriptions", () => {
  it("lists the caller's subscriptions newest first with a cursor", async () => {
    const a = await makeCreator();
    const b = await makeCreator();
    await subscribe(a._id);
    await subscribe(b._id);
    await subscribe();

    const page1 = await asUser(request(app).get(`${BASE}?limit=2`));
    expect(page1.status).toBe(200);
    expect(page1.body.subscriptions).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await asUser(request(app).get(`${BASE}?limit=2&cursor=${page1.body.nextCursor}`));
    expect(page2.body.subscriptions).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("includes the creator's display identity so the app can render a list", async () => {
    await subscribe();
    const res = await asUser(request(app).get(BASE));
    expect(res.body.subscriptions[0].creator).toMatchObject({
      id: creator._id.toString(),
      displayName: "Aria",
    });
  });

  it("filters to active subscriptions on request", async () => {
    const other = await makeCreator();
    const lapsing = await subscribe(other._id);
    await Subscription.findByIdAndUpdate(lapsing.body.id, {
      expiresAt: new Date(Date.now() - 1000),
    });
    await subscribe();

    const all = await asUser(request(app).get(BASE));
    const active = await asUser(request(app).get(`${BASE}?status=active`));

    expect(all.body.subscriptions).toHaveLength(2);
    expect(active.body.subscriptions).toHaveLength(1);
    expect(active.body.subscriptions[0].creator.id).toBe(creator._id.toString());
  });

  it("never leaks another user's subscriptions", async () => {
    await subscribe();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app).get(BASE).set("Authorization", `Bearer ${strangerToken}`);
    expect(res.body.subscriptions).toEqual([]);
  });
});

describe("GET /api/subscriptions/:id", () => {
  it("returns one subscription", async () => {
    const created = await subscribe();
    const res = await asUser(request(app).get(`${BASE}/${created.body.id}`));

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(created.body.id);
  });

  it("404s for someone else's subscription", async () => {
    const created = await subscribe();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app)
      .get(`${BASE}/${created.body.id}`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(res.status).toBe(404);
  });

  it("400s on a malformed id", async () => {
    expect((await asUser(request(app).get(`${BASE}/nope`))).status).toBe(400);
  });
});

describe("POST /api/subscriptions/:id/cancel", () => {
  it("cancels without refunding and keeps access until the period ends", async () => {
    const created = await subscribe();

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/cancel`));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("cancelled");
    expect(res.body.active).toBe(true);
    expect(res.body.autoRenew).toBe(false);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(1000 - PRICE);
  });

  it("is idempotent", async () => {
    const created = await subscribe();
    const first = await asUser(request(app).post(`${BASE}/${created.body.id}/cancel`));
    const second = await asUser(request(app).post(`${BASE}/${created.body.id}/cancel`));

    expect(second.status).toBe(200);
    expect(second.body.cancelledAt).toBe(first.body.cancelledAt);
  });

  it("409s on an already-expired subscription", async () => {
    const created = await subscribe();
    await Subscription.findByIdAndUpdate(created.body.id, { status: "expired" });

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/cancel`));
    expect(res.status).toBe(409);
  });

  it("404s for someone else's subscription", async () => {
    const created = await subscribe();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app)
      .post(`${BASE}/${created.body.id}/cancel`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/subscriptions/:id/renew", () => {
  it("charges today's price and extends from the current expiry", async () => {
    const created = await subscribe();
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: creator._id },
      { "pricing.subscriptionWeekly": 50 }
    );

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/renew`));

    expect(res.status).toBe(200);
    expect(res.body.priceCredits).toBe(50);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(1000 - PRICE - 50);

    const extension =
      (new Date(res.body.expiresAt) - new Date(created.body.expiresAt)) / 86_400_000;
    expect(extension).toBeCloseTo(7, 1);
  });

  it("reactivates a cancelled subscription", async () => {
    const created = await subscribe();
    await asUser(request(app).post(`${BASE}/${created.body.id}/cancel`));

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/renew`));

    expect(res.body.status).toBe("active");
    expect(res.body.cancelledAt).toBeNull();
  });

  it("restarts an expired subscription from now, not from its old expiry", async () => {
    const created = await subscribe();
    await Subscription.findByIdAndUpdate(created.body.id, {
      status: "expired",
      expiresAt: new Date(Date.now() - 30 * 86_400_000),
    });

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/renew`));

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("active");
    const daysLeft = (new Date(res.body.expiresAt) - Date.now()) / 86_400_000;
    expect(daysLeft).toBeCloseTo(7, 1);
  });

  it("402s and changes nothing when the wallet is short", async () => {
    const created = await subscribe();
    await applyTransaction(user._id, "call_debit", -(1000 - PRICE), "drain");

    const res = await asUser(request(app).post(`${BASE}/${created.body.id}/renew`));

    expect(res.status).toBe(402);
    const unchanged = await Subscription.findById(created.body.id);
    expect(unchanged.expiresAt.toISOString()).toBe(created.body.expiresAt);
  });
});

describe("GET /api/provider/me/subscribers", () => {
  it("lists the creator's subscribers with a cursor", async () => {
    await subscribe();
    const second = await provisionUser({ phone: uniquePhone(), name: "Two", role: "user" });
    await applyTransaction(second._id, "seed", 1000, "test");
    await request(app)
      .post(BASE)
      .set("Authorization", `Bearer ${signToken({ id: second._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });

    const res = await asCreator(request(app).get("/api/provider/me/subscribers?limit=1"));

    expect(res.status).toBe(200);
    expect(res.body.subscribers).toHaveLength(1);
    expect(res.body.subscribers[0].user.name).toBeDefined();
    expect(res.body.nextCursor).toBeTruthy();
  });

  it("403s for a non-creator", async () => {
    const res = await asUser(request(app).get("/api/provider/me/subscribers"));
    expect(res.status).toBe(403);
  });

  it("counts every renewal in timesSubscribed and sums the real amounts paid, not the latest price", async () => {
    const created = await subscribe(); // pays PRICE (100)
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: creator._id },
      { "pricing.subscriptionWeekly": 50 }
    );
    await asUser(request(app).post(`${BASE}/${created.body.id}/renew`)); // pays 50 (new price)

    const res = await asCreator(request(app).get("/api/provider/me/subscribers"));

    const row = res.body.subscribers.find((s) => s.subscriptionId === created.body.id);
    expect(row.timesSubscribed).toBe(2);
    expect(row.spendBreakdown.subscriptions).toBe(PRICE + 50);
    expect(row.totalSpentCredits).toBe(PRICE + 50);
  });

  it("adds call and chat spend on top of subscription spend in totalSpentCredits", async () => {
    await subscribe();
    const { default: Call } = await import("../src/models/Call.js");
    const call = await Call.create({
      callerId: user._id,
      providerId: creator._id,
      callType: "audio",
      status: "ended",
      ratePerMinuteSnapshot: 5,
      minutesBilled: 3,
    });
    await applyTransaction(user._id, "call_debit", -15, call._id.toString());
    await applyTransaction(creator._id, "call_credit", 15, call._id.toString());

    const res = await asCreator(request(app).get("/api/provider/me/subscribers"));

    const row = res.body.subscribers.find((s) => s.user.id === user._id.toString());
    expect(row.spendBreakdown.calls).toBe(15);
    expect(row.totalSpentCredits).toBe(PRICE + 15);
  });

  it("topSpenders ranks the whole subscriber base, not just the current page", async () => {
    await subscribe(); // user: PRICE (100)
    const bigSpender = await provisionUser({ phone: uniquePhone(), name: "Big", role: "user" });
    await applyTransaction(bigSpender._id, "seed", 1000, "test");
    await request(app)
      .post(BASE)
      .set("Authorization", `Bearer ${signToken({ id: bigSpender._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });
    const { default: Call } = await import("../src/models/Call.js");
    const call = await Call.create({
      callerId: bigSpender._id,
      providerId: creator._id,
      callType: "video",
      status: "ended",
      ratePerMinuteSnapshot: 100,
      minutesBilled: 5,
    });
    await applyTransaction(bigSpender._id, "call_debit", -500, call._id.toString());
    await applyTransaction(creator._id, "call_credit", 500, call._id.toString());

    const res = await asCreator(request(app).get("/api/provider/me/subscribers?limit=1"));

    expect(res.body.subscribers).toHaveLength(1); // page is capped
    expect(res.body.topSpenders[0].user.id).toBe(bigSpender._id.toString());
    expect(res.body.topSpenders[0].totalSpentCredits).toBe(PRICE + 500);
  });

  it("sort=spend returns every subscriber ranked, highest spend first, with no nextCursor", async () => {
    const created = await subscribe();
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: creator._id },
      { "pricing.subscriptionWeekly": 50 }
    );
    await asUser(request(app).post(`${BASE}/${created.body.id}/renew`));
    const small = await provisionUser({ phone: uniquePhone(), name: "Small", role: "user" });
    await applyTransaction(small._id, "seed", 1000, "test");
    await request(app)
      .post(BASE)
      .set("Authorization", `Bearer ${signToken({ id: small._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });

    const res = await asCreator(request(app).get("/api/provider/me/subscribers?sort=spend"));

    expect(res.status).toBe(200);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.subscribers[0].user.id).toBe(user._id.toString());
    expect(res.body.subscribers[0].totalSpentCredits).toBe(PRICE + 50);
  });

  it("rejects an unknown sort value", async () => {
    const res = await asCreator(request(app).get("/api/provider/me/subscribers?sort=bogus"));
    expect(res.status).toBe(400);
  });
});
