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
