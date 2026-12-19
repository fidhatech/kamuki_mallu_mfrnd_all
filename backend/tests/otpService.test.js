import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// msg91 is mocked at the module boundary — no test ever sends a real message.
const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp }));

const { issueChallenge, resendChallenge, verifyChallenge } = await import(
  "../src/services/otp/otpService.js"
);
const { availableChannels, getChannel } = await import("../src/services/otp/channels/index.js");
const { default: OtpChallenge } = await import("../src/models/OtpChallenge.js");
const { AppError } = await import("../src/utils/AppError.js");

const PHONE = "+919000000001";

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(() => {
  sendSms.mockClear();
  sendWhatsApp.mockClear();
  delete process.env.OTP_WHATSAPP_ENABLED;
  process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
  process.env.OTP_MAX_PER_PHONE_PER_HOUR = "5";
  process.env.OTP_MAX_ATTEMPTS = "5";
  process.env.OTP_TTL_SECONDS = "300";
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

// The delivered code is only observable through the provider mock — exactly how a real
// client sees it, and proof the service never leaks it in its own return value.
const deliveredCode = () => sendSms.mock.calls.at(-1)[0].code;

describe("channel registry", () => {
  it("reports SMS available and WhatsApp hidden by default", () => {
    const names = availableChannels().map((c) => c.name);
    expect(names).toContain("sms");
    expect(names).not.toContain("whatsapp");
  });

  it("reports WhatsApp once explicitly enabled", () => {
    process.env.OTP_WHATSAPP_ENABLED = "true";
    expect(availableChannels().map((c) => c.name)).toContain("whatsapp");
  });

  it("refuses a disabled channel", () => {
    expect(() => getChannel("whatsapp")).toThrow(/not currently available/);
  });

  it("refuses an unknown channel", () => {
    expect(() => getChannel("carrier-pigeon")).toThrow(/unknown channel/);
  });
});

describe("issueChallenge", () => {
  it("creates a challenge and delivers it over SMS", async () => {
    const result = await issueChallenge({ phone: PHONE });

    expect(result.challengeId).toBeDefined();
    expect(result.channel).toBe("sms");
    expect(sendSms).toHaveBeenCalledTimes(1);
    expect(sendSms.mock.calls[0][0].to).toBe(PHONE);
    expect(deliveredCode()).toMatch(/^\d{6}$/);
  });

  it("never returns the code to the caller", async () => {
    const result = await issueChallenge({ phone: PHONE });
    expect(JSON.stringify(result)).not.toContain(deliveredCode());
  });

  it("stores the code encrypted, not in plaintext", async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const row = await OtpChallenge.findById(challengeId);
    expect(row.codeCipher).not.toContain(deliveredCode());
    expect(row.codeCipher.startsWith("v1:")).toBe(true);
  });

  it("records the delivery attempt", async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const row = await OtpChallenge.findById(challengeId);
    expect(row.deliveries).toHaveLength(1);
    expect(row.deliveries[0]).toMatchObject({
      channel: "sms",
      provider: "msg91",
      providerRequestId: "sms-req-1",
      status: "sent",
    });
  });

  it("records a failed delivery and surfaces the error", async () => {
    sendSms.mockRejectedValueOnce(new AppError(502, "SMS delivery failed: bad template"));

    await expect(issueChallenge({ phone: PHONE })).rejects.toThrow(/bad template/);

    const row = await OtpChallenge.findOne({ phone: PHONE });
    expect(row.deliveries[0].status).toBe("failed");
  });

  it("enforces the per-phone hourly cap", async () => {
    process.env.OTP_MAX_PER_PHONE_PER_HOUR = "2";
    await issueChallenge({ phone: PHONE });
    await issueChallenge({ phone: PHONE });

    await expect(issueChallenge({ phone: PHONE })).rejects.toMatchObject({ status: 429 });
  });

  it("does not create a challenge when the channel is unavailable", async () => {
    await expect(issueChallenge({ phone: PHONE, channel: "whatsapp" })).rejects.toThrow(
      /not currently available/
    );
    expect(await OtpChallenge.countDocuments()).toBe(0);
  });
});

describe("verifyChallenge", () => {
  it("accepts the correct code and consumes the challenge", async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const result = await verifyChallenge({ challengeId, code: deliveredCode() });

    expect(result).toMatchObject({ phone: PHONE, isBypass: false });
    expect((await OtpChallenge.findById(challengeId)).consumedAt).toBeTruthy();
  });

  it("rejects a wrong code and counts the attempt", async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });

    await expect(verifyChallenge({ challengeId, code: "000000" })).rejects.toMatchObject({
      status: 401,
    });
    expect((await OtpChallenge.findById(challengeId)).attempts).toBe(1);
  });

  it("kills the challenge once attempts are exhausted", async () => {
    process.env.OTP_MAX_ATTEMPTS = "3";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const code = deliveredCode();

    for (let i = 0; i < 3; i += 1) {
      await expect(verifyChallenge({ challengeId, code: "000000" })).rejects.toThrow();
    }

    // Even the RIGHT code must now fail — the challenge is spent, not merely rate limited.
    await expect(verifyChallenge({ challengeId, code })).rejects.toThrow(/already been used/);
  });

  it("refuses to reuse a consumed challenge", async () => {
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const code = deliveredCode();
    await verifyChallenge({ challengeId, code });

    await expect(verifyChallenge({ challengeId, code })).rejects.toThrow(/already been used/);
  });

  it("refuses an expired challenge", async () => {
    process.env.OTP_TTL_SECONDS = "1";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    await OtpChallenge.findByIdAndUpdate(challengeId, { expiresAt: new Date(Date.now() - 1000) });

    await expect(
      verifyChallenge({ challengeId, code: deliveredCode() })
    ).rejects.toThrow(/expired/);
  });

  it("404s on an unknown challenge id", async () => {
    await expect(
      verifyChallenge({ challengeId: "64b7f0c2f1a2b3c4d5e6f7a8", code: "123456" })
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("resendChallenge", () => {
  it("re-delivers the SAME code on the same channel", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const original = deliveredCode();

    await resendChallenge({ challengeId, channel: "sms" });

    expect(sendSms).toHaveBeenCalledTimes(2);
    expect(deliveredCode()).toBe(original);
  });

  it("re-delivers the SAME code on WhatsApp — the whole point of the fallback", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    process.env.OTP_WHATSAPP_ENABLED = "true";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    const original = deliveredCode();

    const result = await resendChallenge({ challengeId, channel: "whatsapp" });

    expect(result.channel).toBe("whatsapp");
    expect(sendWhatsApp).toHaveBeenCalledTimes(1);
    expect(sendWhatsApp.mock.calls[0][0].code).toBe(original);
    // And the original code still verifies — no competing codes.
    await expect(verifyChallenge({ challengeId, code: original })).resolves.toMatchObject({
      phone: PHONE,
    });
  });

  it("appends each delivery to the same challenge", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    process.env.OTP_WHATSAPP_ENABLED = "true";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    await resendChallenge({ challengeId, channel: "whatsapp" });

    const row = await OtpChallenge.findById(challengeId);
    expect(row.deliveries.map((d) => d.channel)).toEqual(["sms", "whatsapp"]);
    expect(row.resendCount).toBe(1);
    expect(await OtpChallenge.countDocuments()).toBe(1);
  });

  it("enforces the resend cooldown", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
    const { challengeId } = await issueChallenge({ phone: PHONE });

    await expect(resendChallenge({ challengeId, channel: "sms" })).rejects.toMatchObject({
      status: 429,
    });
    expect(sendSms).toHaveBeenCalledTimes(1);
  });

  it("refuses to resend a consumed challenge", async () => {
    process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
    const { challengeId } = await issueChallenge({ phone: PHONE });
    await verifyChallenge({ challengeId, code: deliveredCode() });

    await expect(resendChallenge({ challengeId, channel: "sms" })).rejects.toThrow(
      /already been used/
    );
  });
});
