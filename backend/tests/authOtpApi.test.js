import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp }));

const { createApp } = await import("../src/app.js");
const { default: BypassNumber } = await import("../src/models/BypassNumber.js");
const { default: User } = await import("../src/models/User.js");
const { default: Media } = await import("../src/models/Media.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const PHONE = "+917869088589";
const deliveredCode = () => sendSms.mock.calls.at(-1)[0].code;

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(() => {
  sendSms.mockClear();
  sendWhatsApp.mockClear();
  delete process.env.OTP_WHATSAPP_ENABLED;
  delete process.env.BYPASS_ENABLED;
  process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
  process.env.OTP_MAX_PER_PHONE_PER_HOUR = "5";
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const requestOtp = (body) => request(app).post("/api/auth/otp/request").send(body);
const verifyOtp = (body) => request(app).post("/api/auth/otp/verify").send(body);

describe("GET /api/auth/otp/channels", () => {
  it("lists sms and hides whatsapp by default", async () => {
    const res = await request(app).get("/api/auth/otp/channels").expect(200);
    expect(res.body.channels.map((c) => c.name)).toEqual(["sms"]);
    expect(res.body.default).toBe("sms");
  });

  it("lists whatsapp once enabled, so the client can show the fallback button", async () => {
    process.env.OTP_WHATSAPP_ENABLED = "true";
    const res = await request(app).get("/api/auth/otp/channels").expect(200);
    expect(res.body.channels.map((c) => c.name)).toContain("whatsapp");
  });
});

describe("POST /api/auth/otp/request", () => {
  it("normalizes a bare national number and sends an OTP", async () => {
    const res = await requestOtp({ phone: "7869088589" }).expect(200);

    expect(res.body.phone).toBe(PHONE);
    expect(res.body.challengeId).toBeDefined();
    expect(res.body.channel).toBe("sms");
    expect(sendSms).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed number", async () => {
    await requestOtp({ phone: "abc" }).expect(400);
  });

  it("rejects a missing number", async () => {
    await requestOtp({}).expect(400);
  });

  // Enumeration guard: registered and unregistered numbers must be indistinguishable here.
  it("returns the same shape for registered and unregistered numbers", async () => {
    const unknown = await requestOtp({ phone: PHONE }).expect(200);

    // Actually register the number, so the second request is genuinely a "known" one.
    const verified = await verifyOtp({
      challengeId: unknown.body.challengeId,
      code: deliveredCode(),
    }).expect(200);
    await request(app)
      .post("/api/auth/signup/complete")
      .send({ signupToken: verified.body.signupToken, name: "Asha", role: "user" })
      .expect(201);

    const known = await requestOtp({ phone: PHONE }).expect(200);

    expect(Object.keys(known.body).sort()).toEqual(Object.keys(unknown.body).sort());
    expect(known.body.channel).toBe(unknown.body.channel);
    expect(known.body).not.toHaveProperty("isNewUser");
  });

  it("429s past the hourly cap", async () => {
    process.env.OTP_MAX_PER_PHONE_PER_HOUR = "2";
    await requestOtp({ phone: PHONE }).expect(200);
    await requestOtp({ phone: PHONE }).expect(200);
    await requestOtp({ phone: PHONE }).expect(429);
  });

  it("502s when the provider rejects the send", async () => {
    const { AppError } = await import("../src/utils/AppError.js");
    sendSms.mockRejectedValueOnce(new AppError(502, "SMS delivery failed: bad template"));

    const res = await requestOtp({ phone: PHONE }).expect(502);
    expect(res.body.error.message).toMatch(/bad template/);
  });
});

describe("the full signup journey", () => {
  it("request → verify → complete → authenticated", async () => {
    const { body: challenge } = await requestOtp({ phone: PHONE }).expect(200);

    const verified = await verifyOtp({
      challengeId: challenge.challengeId,
      code: deliveredCode(),
    }).expect(200);

    expect(verified.body.isNewUser).toBe(true);
    expect(verified.body.signupToken).toBeDefined();
    expect(verified.body.token).toBeUndefined();

    const signedUp = await request(app)
      .post("/api/auth/signup/complete")
      .send({ signupToken: verified.body.signupToken, name: "Asha", role: "service_provider" })
      .expect(201);

    expect(signedUp.body.user).toMatchObject({ phone: PHONE, role: "service_provider" });

    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${signedUp.body.token}`)
      .expect(200);

    expect(me.body.user.phone).toBe(PHONE);
  });

  it("returns a session directly on a returning login", async () => {
    const first = await requestOtp({ phone: PHONE }).expect(200);
    const v1 = await verifyOtp({ challengeId: first.body.challengeId, code: deliveredCode() });
    await request(app)
      .post("/api/auth/signup/complete")
      .send({ signupToken: v1.body.signupToken, name: "Asha", role: "user" })
      .expect(201);

    const second = await requestOtp({ phone: PHONE }).expect(200);
    const v2 = await verifyOtp({
      challengeId: second.body.challengeId,
      code: deliveredCode(),
    }).expect(200);

    expect(v2.body.isNewUser).toBe(false);
    expect(v2.body.token).toBeDefined();
    expect(v2.body.signupToken).toBeUndefined();
  });

  // A signup token proves a phone, not an identity — it must not open authenticated routes.
  it("refuses a signup token on an authenticated route", async () => {
    const { body: challenge } = await requestOtp({ phone: PHONE });
    const verified = await verifyOtp({
      challengeId: challenge.challengeId,
      code: deliveredCode(),
    });

    await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${verified.body.signupToken}`)
      .expect(401);
  });

  it("rejects a wrong code with 401 and a remaining-attempts hint", async () => {
    const { body: challenge } = await requestOtp({ phone: PHONE });
    const res = await verifyOtp({ challengeId: challenge.challengeId, code: "000000" }).expect(401);
    expect(res.body.error.message).toMatch(/attempts remaining/);
  });
});

describe("PATCH /api/auth/me", () => {
  it("sets the account-level photo end to end", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const token = signToken({ id: user._id, role: "user" });
    const media = await Media.create({
      ownerId: user._id,
      kind: "profile_photo",
      s3Key: `profile/${user._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
    });

    const res = await request(app)
      .patch("/api/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ profilePhotoId: media._id.toString() });

    expect(res.status).toBe(200);
    expect(res.body.user.profilePhotoId).toBe(media._id.toString());
  });

  it("renames the account, trimmed, and refuses an empty or over-long name", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const token = signToken({ id: user._id, role: "user" });
    const patch = (body) =>
      request(app).patch("/api/auth/me").set("Authorization", `Bearer ${token}`).send(body);

    const res = await patch({ name: "  Arjun   Nair " });
    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("Arjun Nair");

    await patch({ name: "   " }).expect(400);
    await patch({ name: "x".repeat(51) }).expect(400);
    await patch({ name: 42 }).expect(400);
  });

  it("400s without a profilePhotoId", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const token = signToken({ id: user._id, role: "user" });

    await request(app)
      .patch("/api/auth/me")
      .set("Authorization", `Bearer ${token}`)
      .send({})
      .expect(400);
  });
});

describe("POST /api/auth/otp/resend", () => {
  it("re-sends the same code on WhatsApp when enabled", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    process.env.OTP_WHATSAPP_ENABLED = "true";

    const { body: challenge } = await requestOtp({ phone: PHONE });
    const original = deliveredCode();

    const res = await request(app)
      .post("/api/auth/otp/resend")
      .send({ challengeId: challenge.challengeId, channel: "whatsapp" })
      .expect(200);

    expect(res.body.channel).toBe("whatsapp");
    expect(sendWhatsApp.mock.calls[0][0].code).toBe(original);

    // The original code still works — no competing codes in flight.
    await verifyOtp({ challengeId: challenge.challengeId, code: original }).expect(200);
  });

  it("400s when WhatsApp is not enabled", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    const { body: challenge } = await requestOtp({ phone: PHONE });

    const res = await request(app)
      .post("/api/auth/otp/resend")
      .send({ challengeId: challenge.challengeId, channel: "whatsapp" })
      .expect(400);

    expect(res.body.error.message).toMatch(/not currently available/);
  });

  it("429s inside the cooldown window", async () => {
    const { body: challenge } = await requestOtp({ phone: PHONE });
    await request(app)
      .post("/api/auth/otp/resend")
      .send({ challengeId: challenge.challengeId })
      .expect(429);
  });

  it("404s on an unknown challenge", async () => {
    await request(app)
      .post("/api/auth/otp/resend")
      .send({ challengeId: "64b7f0c2f1a2b3c4d5e6f7a8" })
      .expect(404);
  });
});

describe("bypass numbers over HTTP", () => {
  it("signs in with the fixed code and no message sent", async () => {
    await BypassNumber.create({
      phone: PHONE,
      code: "123456",
      role: "user",
      name: "Reviewer",
    });

    const { body: challenge } = await requestOtp({ phone: PHONE }).expect(200);
    expect(sendSms).not.toHaveBeenCalled();
    expect(challenge.channel).toBeNull();

    const res = await verifyOtp({ challengeId: challenge.challengeId, code: "123456" }).expect(200);

    expect(res.body.isNewUser).toBe(false);
    expect(res.body.user).toMatchObject({ phone: PHONE, role: "user", name: "Reviewer" });

    await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${res.body.token}`)
      .expect(200);
  });
});
