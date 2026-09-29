import { describe, it, expect } from "@jest/globals";
import { seal, open, safeEqual } from "../src/utils/secretBox.js";

describe("secretBox", () => {
  it("round-trips a value", () => {
    expect(open(seal("482915"))).toBe("482915");
  });

  it("produces different ciphertext for the same input (random IV)", () => {
    expect(seal("482915")).not.toBe(seal("482915"));
  });

  it("rejects tampered ciphertext rather than returning garbage", () => {
    const sealed = seal("482915");
    const [v, iv, tag, ct] = sealed.split(":");
    const flipped = ct[0] === "A" ? `B${ct.slice(1)}` : `A${ct.slice(1)}`;
    expect(() => open(`${v}:${iv}:${tag}:${flipped}`)).toThrow();
  });

  it("rejects a malformed sealed value", () => {
    expect(() => open("garbage")).toThrow(/malformed/);
  });
});

describe("domain separation", () => {
  it("different domains produce non-interchangeable ciphertext", () => {
    const sealedA = seal("12345", "fidha-otp-v1");
    const sealedB = seal("12345", "fidha-payout-v1");
    expect(open(sealedA, "fidha-otp-v1")).toBe("12345");
    expect(() => open(sealedA, "fidha-payout-v1")).toThrow();
  });

  it("defaults to the original OTP domain when no domain is passed, for existing call sites", () => {
    const sealed = seal("54321");
    expect(open(sealed)).toBe("54321");
  });
});

describe("safeEqual", () => {
  it("matches identical strings", () => {
    expect(safeEqual("123456", "123456")).toBe(true);
  });

  it("rejects different strings and differing lengths without throwing", () => {
    expect(safeEqual("123456", "654321")).toBe(false);
    expect(safeEqual("123456", "1234")).toBe(false);
  });
});
