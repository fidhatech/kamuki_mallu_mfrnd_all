import { describe, it, expect, beforeAll, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp }));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);

const app = createApp();
const PHONE = "+919000000501";

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const seed = (body) => request(app).post("/api/seed/user").send(body);
const topup = (body) => request(app).post("/api/seed/topup").send(body);

describe("POST /api/seed/user", () => {
  it("creates a phone-identified user with no email or password", async () => {
    const res = await seed({ phone: PHONE, name: "Grace", role: "user" }).expect(201);

    expect(res.body.user).toMatchObject({ phone: PHONE, email: null, role: "user" });
    expect(await Wallet.findOne({ userId: res.body.user.id })).toBeTruthy();
  });

  it("normalizes a bare national number", async () => {
    const res = await seed({ phone: "9000000501", name: "Grace", role: "user" }).expect(201);
    expect(res.body.user.phone).toBe(PHONE);
  });

  it("upserts by phone rather than creating a duplicate", async () => {
    await seed({ phone: PHONE, name: "Grace", role: "user" }).expect(201);
    const second = await seed({ phone: PHONE, name: "Grace Hopper", role: "user" }).expect(200);

    expect(second.body.user.name).toBe("Grace Hopper");
    expect(await User.countDocuments({ phone: PHONE })).toBe(1);
  });

  it("seeds a service provider with split audio/video rates", async () => {
    const res = await seed({
      phone: PHONE,
      name: "Provider",
      role: "service_provider",
      ratePerMinuteAudio: 8,
      ratePerMinuteVideo: 20,
    }).expect(201);

    const profile = await ServiceProviderProfile.findOne({ userId: res.body.user.id });
    expect(profile.pricing.audioPerMinute).toBe(8);
    expect(profile.pricing.videoPerMinute).toBe(20);
  });

  it("still honours the legacy ratePerMinute shorthand for both rates", async () => {
    const res = await seed({
      phone: PHONE,
      name: "Provider",
      role: "service_provider",
      ratePerMinute: 12,
    }).expect(201);

    const profile = await ServiceProviderProfile.findOne({ userId: res.body.user.id });
    expect(profile.pricing.audioPerMinute).toBe(12);
    expect(profile.pricing.videoPerMinute).toBe(12);
  });

  it("adds initialBalance through the ledger", async () => {
    const res = await seed({
      phone: PHONE,
      name: "Grace",
      role: "user",
      initialBalance: 1000,
    }).expect(201);

    expect(res.body.wallet.balance).toBe(1000);
  });

  it("seeds an admin from email and password instead of a phone", async () => {
    const res = await seed({
      email: "seeded-admin@test.com",
      password: "s3cret",
      name: "Admin",
      role: "admin",
    }).expect(201);

    expect(res.body.user).toMatchObject({ email: "seeded-admin@test.com", phone: null });
    expect(res.body.wallet).toBeNull();
  });

  it("produces a seeded admin that can actually log in", async () => {
    await seed({
      email: "seeded-admin@test.com",
      password: "s3cret",
      name: "Admin",
      role: "admin",
    }).expect(201);

    await request(app)
      .post("/api/auth/login")
      .send({ email: "seeded-admin@test.com", password: "s3cret" })
      .expect(200);
  });

  it("rejects a non-admin without a phone", async () => {
    await seed({ name: "Nobody", role: "user" }).expect(400);
  });

  it("rejects an admin without email and password", async () => {
    await seed({ name: "Admin", role: "admin" }).expect(400);
  });

  it("rejects a bad role and a non-integer balance", async () => {
    await seed({ phone: PHONE, name: "X", role: "wizard" }).expect(400);
    await seed({ phone: PHONE, name: "X", role: "user", initialBalance: 1.5 }).expect(400);
  });

  // The whole point of seeding under the new identity model: the account is real enough
  // to sign in through the ordinary OTP flow.
  it("creates an account that can sign in via OTP with no signup step", async () => {
    await seed({ phone: PHONE, name: "Grace", role: "user" }).expect(201);

    const challenge = await request(app)
      .post("/api/auth/otp/request")
      .send({ phone: PHONE })
      .expect(200);

    const verified = await request(app)
      .post("/api/auth/otp/verify")
      .send({
        challengeId: challenge.body.challengeId,
        code: sendSms.mock.calls.at(-1)[0].code,
      })
      .expect(200);

    expect(verified.body.isNewUser).toBe(false);
    expect(verified.body.user.name).toBe("Grace");
  });
});

describe("POST /api/seed/topup", () => {
  it("tops up by phone", async () => {
    await seed({ phone: PHONE, name: "Grace", role: "user", initialBalance: 100 }).expect(201);

    const res = await topup({ phone: PHONE, amount: 500 }).expect(200);
    expect(res.body.wallet.balance).toBe(600);
    expect(res.body.transaction).toMatchObject({ type: "topup", amount: 500 });
  });

  it("accepts a bare national number", async () => {
    await seed({ phone: PHONE, name: "Grace", role: "user" }).expect(201);
    await topup({ phone: "9000000501", amount: 50 }).expect(200);
  });

  it("404s for an unknown number", async () => {
    await topup({ phone: "+919999999999", amount: 50 }).expect(404);
  });

  it("rejects a missing identifier or a zero amount", async () => {
    await topup({ amount: 50 }).expect(400);
    await topup({ phone: PHONE, amount: 0 }).expect(400);
  });
});
