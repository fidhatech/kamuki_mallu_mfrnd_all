import { describe, it, expect } from "@jest/globals";
import { normalizePhone, toMsg91Format } from "../src/utils/phone.js";
import { AppError } from "../src/utils/AppError.js";

describe("normalizePhone", () => {
  it("keeps an explicit E.164 number", () => {
    expect(normalizePhone("+917869088589")).toBe("+917869088589");
  });

  it("prefixes the default country code onto a bare national number", () => {
    expect(normalizePhone("7869088589")).toBe("+917869088589");
  });

  it("strips spaces, dashes and parentheses", () => {
    expect(normalizePhone("+91 (786) 908-8589")).toBe("+917869088589");
  });

  it("treats a country-coded number without a plus as already complete", () => {
    expect(normalizePhone("917869088589")).toBe("+917869088589");
  });

  it("rejects empty input", () => {
    expect(() => normalizePhone("")).toThrow(AppError);
    expect(() => normalizePhone(null)).toThrow(AppError);
  });

  it("rejects a number with no digits", () => {
    expect(() => normalizePhone("not-a-phone")).toThrow(AppError);
  });

  it("rejects an implausibly long number", () => {
    expect(() => normalizePhone("+1234567890123456789")).toThrow(AppError);
  });
});

describe("toMsg91Format", () => {
  it("drops the leading plus", () => {
    expect(toMsg91Format("+917869088589")).toBe("917869088589");
  });
});
