import crypto from "node:crypto";

const OTP_LENGTH = Number(process.env.OTP_LENGTH) || 6;

// crypto.randomInt, not Math.random — an OTP guessable from a seeded PRNG is not an OTP.
export const generateCode = (length = OTP_LENGTH) => {
  let code = "";
  for (let i = 0; i < length; i += 1) {
    code += crypto.randomInt(0, 10).toString();
  }
  return code;
};
