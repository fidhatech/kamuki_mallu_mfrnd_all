import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp }));

const { issueChallenge, verifyChallenge, resolveBypass } = await import(
  "../src/services/otp/otpService.js"
);
const { resolveVerifiedPhone } = await import("../src/services/authService.js");
const { default: BypassNumber } = await import("../src/models/BypassNumber.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { default: AuthAuditLog } = await import("../src/models/AuthAuditLog.js");

const PHONE = "+919000000042";
const CODE = "123456";

const makeBypass = (overrides = {}) =>
  BypassNumber.create({
    phone: PHONE,
    code: CODE,
    role: "user",
    name: "Play Store Reviewer",
    ...overrides,
  });

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(() => {
  sendSms.mockClear();
  sendWhatsApp.mockClear();
  delete process.env.BYPASS_ENABLED;
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("resolveBypass", () => {
  it("finds an active entry", async () => {
    await makeBypass();
    expect(await resolveBypass(PHONE)).toBeTruthy();
  });

  it("ignores an inactive entry", async () => {
    await makeBypass({ isActive: false });
    expect(await resolveBypass(PHONE)).toBeNull();
  });

  it("ignores an expired entry", async () => {
    await makeBypass({ expiresAt: new Date(Date.now() - 1000) });
    expect(await resolveBypass(PHONE)).toBeNull();
  });

  it("honours an entry whose expiry is still in the future", async () => {
    await makeBypass({ expiresAt: new Date(Date.now() + 60_000) });
    expect(await resolveBypass(PHONE)).toBeTruthy();
  });

  it("is completely disabled by the BYPASS_ENABLED kill switch", async () => {
    await makeBypass();
    process.env.BYPASS_ENABLED = "false";
    expect(await resolveBypass(PHONE)).toBeNull();
  });

  it("ignores unrelated numbers", async () => {
    await makeBypass();
    expect(await resolveBypass("+919999999999")).toBeNull();
  });
});

describe("issuing a challenge for a bypass number", () => {
  it("sends absolutely nothing", async () => {
    await makeBypass();
    const result = await issueChallenge({ phone: PHONE });

    expect(sendSms).not.toHaveBeenCalled();
    expect(sendWhatsApp).not.toHaveBeenCalled();
    expect(result.channel).toBeNull();
  });

  it("accepts the entry's fixed code", async () => {
    await makeBypass();
    const { challengeId } = await issueChallenge({ phone: PHONE });

    const result = await verifyChallenge({ challengeId, code: CODE });
    expect(result).toMatchObject({ phone: PHONE, isBypass: true });
  });

  it("still rejects a wrong code", async () => {
    await makeBypass();
    const { challengeId } = await issueChallenge({ phone: PHONE });

    await expect(verifyChallenge({ challengeId, code: "999999" })).rejects.toMatchObject({
      status: 401,
    });
  });

  it("skips the hourly cap so a reviewer can retry freely", async () => {
    process.env.OTP_MAX_PER_PHONE_PER_HOUR = "2";
    await makeBypass();

    for (let i = 0; i < 5; i += 1) {
      await expect(issueChallenge({ phone: PHONE })).resolves.toBeDefined();
    }
    delete process.env.OTP_MAX_PER_PHONE_PER_HOUR;
  });

  it("falls back to a real SMS when the kill switch is off", async () => {
    await makeBypass();
    process.env.BYPASS_ENABLED = "false";

    const result = await issueChallenge({ phone: PHONE });

    expect(result.channel).toBe("sms");
    expect(sendSms).toHaveBeenCalledTimes(1);
    // And the fixed code must NOT work — a real random code was generated and sent.
    await expect(
      verifyChallenge({ challengeId: result.challengeId, code: CODE })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("falls back to a real SMS for an inactive entry", async () => {
    await makeBypass({ isActive: false });
    const result = await issueChallenge({ phone: PHONE });

    expect(result.channel).toBe("sms");
    expect(sendSms).toHaveBeenCalledTimes(1);
  });
});

describe("first bypass login", () => {
  const loginWithBypass = async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const verified = await verifyChallenge({ challengeId, code: CODE });
    return resolveVerifiedPhone({ ...verified, ip: "203.0.113.7" });
  };

  it("auto-creates the account with the entry's role and name — no signup form", async () => {
    await makeBypass({ role: "service_provider", name: "Store Reviewer" });

    const result = await loginWithBypass();

    expect(result.isNewUser).toBe(false);
    expect(result.token).toBeDefined();
    expect(result.user).toMatchObject({
      phone: PHONE,
      role: "service_provider",
      name: "Store Reviewer",
    });
  });

  it("provisions the wallet and provider profile like a normal signup", async () => {
    await makeBypass({ role: "service_provider" });
    const result = await loginWithBypass();

    expect(await Wallet.findOne({ userId: result.user.id })).toBeTruthy();
    expect(await ServiceProviderProfile.findOne({ userId: result.user.id })).toBeTruthy();
  });

  it("creates a 'user' role account when the entry says user", async () => {
    await makeBypass({ role: "user" });
    const result = await loginWithBypass();

    expect(result.user.role).toBe("user");
    expect(await ServiceProviderProfile.findOne({ userId: result.user.id })).toBeNull();
  });

  it("writes an audit row for every bypass login", async () => {
    await makeBypass();
    await loginWithBypass();

    const logs = await AuthAuditLog.find({ action: "bypass_login" });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ phone: PHONE, ip: "203.0.113.7" });
  });

  it("reuses the same account on subsequent logins", async () => {
    await makeBypass();
    const first = await loginWithBypass();
    const second = await loginWithBypass();

    expect(second.user.id).toBe(first.user.id);
    expect(await User.countDocuments({ phone: PHONE })).toBe(1);
    expect(await AuthAuditLog.countDocuments({ action: "bypass_login" })).toBe(2);
  });
});
