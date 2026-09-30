import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");
const { splitCharge, syncCreatorsToPlatform } = await import("../src/services/platformPricingService.js");

// Only admins price anything: once platform-wide, optionally overridden per creator, field
// by field. Every creator's effective `pricing.*` / `commission.*` must track that rule.

const app = createApp();
let phoneSeq = 0;
const uniquePhone = () => `+9187${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;
let adminToken;

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const makeCreator = () => provisionUser({ phone: uniquePhone(), name: "C", role: "service_provider" });
const profileOf = (id) => ServiceProviderProfile.findOne({ userId: id });
const setPlatform = (body) => asAdmin(request(app).patch("/api/admin/pricing")).send(body);
const setCreator = (id, body) => asAdmin(request(app).patch(`/api/admin/creators/${id}/pricing`)).send(body);

beforeAll(async () => {
  await connectTestReplSet();
  await Subscription.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });
});

afterEach(clearTestReplSet);
afterAll(closeTestReplSet);

describe("splitCharge", () => {
  it.each([
    [5, 30, 2, 3], // 1.5 rounds up for the platform
    [100, 20, 20, 80],
    [7, 0, 0, 7],
    [7, 100, 7, 0],
    [1, 1, 1, 0], // any non-zero cut of 1 credit takes it
  ])("%i credits at %i%% → platform %i, creator %i", (amount, pct, platform, creator) => {
    expect(splitCharge(amount, pct)).toEqual({ platform, creator });
  });
});

describe("platform pricing", () => {
  it("starts unpriced with 0% commission", async () => {
    const res = await asAdmin(request(app).get("/api/admin/pricing"));
    expect(res.status).toBe(200);
    expect(res.body.pricing).toEqual({
      audioPerMinute: null,
      videoPerMinute: null,
      chatPerMinute: null,
      subscriptionWeekly: null,
    });
    expect(res.body.commission).toEqual({ audio: 0, video: 0, chat: 0, subscription: 0, content: 0 });
  });

  it("applies to existing creators at once, and to creators who sign up later", async () => {
    const before = await makeCreator();
    const res = await setPlatform({
      pricing: { audioPerMinute: 5, videoPerMinute: 8 },
      commission: { audio: 30 },
    });
    expect(res.status).toBe(200);
    expect(res.body.pricing.audioPerMinute).toBe(5);

    const after = await makeCreator();
    for (const id of [before._id, after._id]) {
      const p = await profileOf(id);
      expect(p.pricing.audioPerMinute).toBe(5);
      expect(p.pricing.videoPerMinute).toBe(8);
      expect(p.pricing.chatPerMinute).toBeUndefined();
      expect(p.commission.audio).toBe(30);
    }
  });

  it("clearing a platform price makes it unavailable again", async () => {
    const c = await makeCreator();
    await setPlatform({ pricing: { chatPerMinute: 3 } });
    await setPlatform({ pricing: { chatPerMinute: null } });
    expect((await profileOf(c._id)).pricing.chatPerMinute).toBeUndefined();
  });

  it("rejects bad values and non-admins", async () => {
    expect((await setPlatform({ pricing: { audioPerMinute: 2.5 } })).status).toBe(400);
    expect((await setPlatform({ pricing: { audioPerMinute: -1 } })).status).toBe(400);
    expect((await setPlatform({ commission: { audio: 101 } })).status).toBe(400);
    expect((await setPlatform({ commission: { audio: null } })).status).toBe(400);
    expect((await setPlatform({})).status).toBe(400);

    const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
    const res = await request(app)
      .patch("/api/admin/pricing")
      .set("Authorization", `Bearer ${signToken({ id: user._id, role: "user" })}`)
      .send({ pricing: { audioPerMinute: 1 } });
    expect(res.status).toBe(403);
  });
});

describe("per-creator overrides", () => {
  it("an override survives platform changes; null hands the field back to the platform", async () => {
    const c = await makeCreator();
    const other = await makeCreator();
    await setPlatform({ pricing: { audioPerMinute: 5 }, commission: { audio: 30 } });

    const res = await setCreator(c._id, { audioPerMinute: 12, commission: { audio: 10 } });
    expect(res.status).toBe(200);
    expect(res.body.pricing.audioPerMinute).toBe(12);
    expect(res.body.pricingOverride.audioPerMinute).toBe(12);
    expect(res.body.commission.audio).toBe(10);
    expect(res.body.commissionOverride.audio).toBe(10);

    await setPlatform({ pricing: { audioPerMinute: 6 }, commission: { audio: 40 } });
    expect((await profileOf(c._id)).pricing.audioPerMinute).toBe(12);
    expect((await profileOf(c._id)).commission.audio).toBe(10);
    expect((await profileOf(other._id)).pricing.audioPerMinute).toBe(6);

    const back = await setCreator(c._id, { audioPerMinute: null, commission: { audio: null } });
    expect(back.body.pricing.audioPerMinute).toBe(6);
    expect(back.body.pricingOverride.audioPerMinute).toBeNull();
    expect(back.body.commission.audio).toBe(40);
  });

  it("the creator page carries overrides and commission", async () => {
    const c = await makeCreator();
    await setCreator(c._id, { chatPerMinute: 4 });
    const res = await asAdmin(request(app).get(`/api/admin/creators/${c._id}`));
    expect(res.body.pricingOverride).toEqual({
      audioPerMinute: null,
      videoPerMinute: null,
      chatPerMinute: 4,
      subscriptionWeekly: null,
    });
    expect(res.body.commission.chat).toBe(0);
  });

  it("the startup sync resets self-set prices on creators without an override", async () => {
    const c = await makeCreator();
    // What a creator-set price looked like before admin-only pricing.
    await ServiceProviderProfile.updateOne({ userId: c._id }, { "pricing.audioPerMinute": 99 });
    await syncCreatorsToPlatform();
    expect((await profileOf(c._id)).pricing.audioPerMinute).toBeUndefined();
  });
});

describe("billing blocks", () => {
  it("default to a minute, follow the platform, and can be overridden per creator", async () => {
    const c = await makeCreator();
    const other = await makeCreator();
    expect((await profileOf(c._id)).billingBlockSeconds.audio).toBe(60);

    const res = await setPlatform({ billingBlockSeconds: { audio: 10, chat: 3600 } });
    expect(res.status).toBe(200);
    expect(res.body.billingBlockSeconds).toEqual({ audio: 10, video: 60, chat: 3600 });
    expect((await profileOf(other._id)).billingBlockSeconds.chat).toBe(3600);

    const over = await setCreator(c._id, { billingBlockSeconds: { audio: 1 } });
    expect(over.body.billingBlockSeconds.audio).toBe(1);
    expect(over.body.billingBlockSecondsOverride.audio).toBe(1);
    await setPlatform({ billingBlockSeconds: { audio: 30 } });
    expect((await profileOf(c._id)).billingBlockSeconds.audio).toBe(1);
    expect((await profileOf(other._id)).billingBlockSeconds.audio).toBe(30);

    const back = await setCreator(c._id, { billingBlockSeconds: { audio: null } });
    expect(back.body.billingBlockSeconds.audio).toBe(30);
  });

  it("reject anything but whole seconds from 1 to a day", async () => {
    for (const bad of [0, 1.5, 86_401, null]) {
      expect((await setPlatform({ billingBlockSeconds: { audio: bad } })).status).toBe(400);
    }
  });

  it("reach the access verdict, so clients can label the price", async () => {
    await setPlatform({ pricing: { videoPerMinute: 0 }, billingBlockSeconds: { video: 10 } });
    const creator = await makeCreator();
    const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
    const { canAccess } = await import("../src/services/accessService.js");
    const verdict = await canAccess({ userId: user._id, creatorId: creator._id, feature: "video" });
    expect(verdict).toMatchObject({ allowed: true, rate: 0, blockSeconds: 10 });
  });
});

describe("subscription period", () => {
  it("is admin-set, overridable per creator, and fixes how long a purchase lasts", async () => {
    await setPlatform({ pricing: { subscriptionWeekly: 30 }, subscriptionPeriodDays: 30 });
    const monthly = await makeCreator();
    const daily = await makeCreator();
    expect((await setCreator(daily._id, { subscriptionPeriodDays: 1 })).body.subscriptionPeriodDays).toBe(1);

    const fan = await provisionUser({ phone: uniquePhone(), name: "Fan", role: "user" });
    await applyTransaction(fan._id, "seed", 100, "test");
    const auth = `Bearer ${signToken({ id: fan._id, role: "user" })}`;
    const buy = (creator) =>
      request(app).post("/api/subscriptions").set("Authorization", auth).send({ creatorId: creator._id.toString() });

    const DAY = 86_400_000;
    for (const [creator, days] of [[monthly, 30], [daily, 1]]) {
      const res = await buy(creator);
      expect(res.status).toBe(201);
      const sub = await Subscription.findOne({ userId: fan._id, creatorId: creator._id });
      expect(sub.periodDays).toBe(days);
      expect(Math.round((sub.expiresAt - sub.startedAt) / DAY)).toBe(days);
    }

    const card = await request(app).get(`/api/creators/${monthly._id}`).set("Authorization", auth);
    expect(card.body.subscriptionPeriodDays).toBe(30);
  });

  it("rejects anything but whole days from 1 to a year", async () => {
    for (const bad of [0, 1.5, 366, null]) {
      expect((await setPlatform({ subscriptionPeriodDays: bad })).status).toBe(400);
    }
  });
});

describe("creators never see what users pay", () => {
  it("their profile, discovery and subscriber list carry only net earnings", async () => {
    await setPlatform({
      pricing: { audioPerMinute: 10, videoPerMinute: 20, chatPerMinute: 4, subscriptionWeekly: 50 },
      commission: { audio: 30, video: 30, chat: 25, subscription: 20 },
    });
    const creator = await makeCreator();
    const other = await makeCreator();
    const creatorAuth = `Bearer ${signToken({ id: creator._id, role: "service_provider" })}`;

    const me = await request(app).get("/api/provider/me").set("Authorization", creatorAuth);
    expect(me.body.pricing).toBeUndefined();
    expect(me.body.earningRates).toEqual({ audio: 7, video: 14, chat: 3, subscriptionWeekly: 40 });

    const list = await request(app).get("/api/creators").set("Authorization", creatorAuth);
    expect(list.status).toBe(200);
    expect(list.body.creators.every((c) => c.pricing === undefined)).toBe(true);
    const card = await request(app).get(`/api/creators/${other._id}`).set("Authorization", creatorAuth);
    expect(card.body.pricing).toBeUndefined();
    expect(Object.values(card.body.access).every((v) => v.rate === null)).toBe(true);
    for (const q of ["sort=price", "maxAudioRate=15"]) {
      expect((await request(app).get(`/api/creators?${q}`).set("Authorization", creatorAuth)).status).toBe(400);
    }

    // A fan subscribes at 50; the creator's list shows the 40 they earned, never the 50.
    const fan = await provisionUser({ phone: uniquePhone(), name: "Fan", role: "user" });
    await applyTransaction(fan._id, "seed", 100, "test");
    await request(app)
      .post("/api/subscriptions")
      .set("Authorization", `Bearer ${signToken({ id: fan._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });
    const subs = await request(app).get("/api/provider/me/subscribers").set("Authorization", creatorAuth);
    expect(subs.body.subscribers[0]).toMatchObject({ creatorCredits: 40, totalSpentCredits: 40 });
    expect(subs.body.subscribers[0].priceCredits).toBeUndefined();
    expect(subs.body.topSpenders[0].totalSpentCredits).toBe(40);
    // No field anywhere in the creator's copy carries the fan's price.
    const numbers = JSON.stringify(subs.body).match(/"\w+":\d+/g) ?? [];
    expect(numbers.filter((kv) => kv.endsWith(":50"))).toEqual([]);

    // The admin still sees the gross.
    const adminView = await asAdmin(request(app).get(`/api/admin/creators/${creator._id}/subscribers`));
    expect(adminView.body.subscribers[0]).toMatchObject({ priceCredits: 50, creatorCredits: 40, totalSpentCredits: 50 });
  });
});

describe("commission on money that moves", () => {
  it("a subscription credits the creator net; the subscriber pays in full", async () => {
    await setPlatform({ pricing: { subscriptionWeekly: 50 }, commission: { subscription: 30 } });
    const creator = await makeCreator();
    const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
    await applyTransaction(user._id, "seed", 100, "test");

    const res = await request(app)
      .post("/api/subscriptions")
      .set("Authorization", `Bearer ${signToken({ id: user._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });
    expect(res.status).toBe(201);

    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(50);
    expect((await Wallet.findOne({ userId: creator._id })).balance).toBe(35);
  });

  it("an unpriced subscription can't be bought", async () => {
    const creator = await makeCreator();
    const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
    const res = await request(app)
      .post("/api/subscriptions")
      .set("Authorization", `Bearer ${signToken({ id: user._id, role: "user" })}`)
      .send({ creatorId: creator._id.toString() });
    expect(res.status).toBe(409);
  });
});
