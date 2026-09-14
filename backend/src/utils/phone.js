import { AppError } from "./AppError.js";

const DEFAULT_COUNTRY_CODE = process.env.DEFAULT_COUNTRY_CODE || "91";

// Deliberately small: strip formatting, accept either an explicit +<cc> number or a bare
// national number that we prefix with DEFAULT_COUNTRY_CODE. This covers India-first traffic
// without pulling in libphonenumber. If you start taking real multi-country signups, swap
// this one function for libphonenumber-js — nothing else parses phone numbers.
export const normalizePhone = (input) => {
  if (typeof input !== "string" || !input.trim()) {
    throw new AppError(400, "phone is required");
  }

  const trimmed = input.trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (!digits) {
    throw new AppError(400, "phone must contain digits");
  }

  let e164Digits;
  if (hasPlus) {
    e164Digits = digits;
  } else if (digits.length <= 10) {
    e164Digits = `${DEFAULT_COUNTRY_CODE}${digits}`;
  } else {
    // Already carries a country code (e.g. "917869088589") but no leading plus.
    e164Digits = digits;
  }

  if (e164Digits.length < 8 || e164Digits.length > 15) {
    throw new AppError(400, "phone is not a valid number");
  }

  return `+${e164Digits}`;
};

// msg91 wants digits only, no leading plus.
export const toMsg91Format = (e164) => e164.replace(/^\+/, "");
