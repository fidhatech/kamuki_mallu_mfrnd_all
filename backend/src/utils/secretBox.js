import crypto from "node:crypto";

// Authenticated symmetric encryption for short-lived secrets (OTP codes).
//
// Why encrypt rather than hash: the product requires re-delivering the SAME code on a second
// channel ("didn't get the SMS? send it on WhatsApp"), which a one-way hash makes impossible.
// AES-256-GCM keeps the code unreadable in a database dump while remaining recoverable by the
// app, and the GCM tag means tampered ciphertext fails loudly instead of decrypting to garbage.

const ALGORITHM = "aes-256-gcm";

// A dedicated key is preferred, but deriving one from JWT_SECRET via HKDF means the app works
// out of the box without operators having to provision a second secret. The `info` string
// domain-separates this key from any other use of JWT_SECRET.
// `domain` HKDF-separates keys between unrelated uses of the same JWT_SECRET/OTP_ENCRYPTION_KEY
// (OTP codes vs. payout method bank/UPI details, so far) — defaults to the original OTP domain
// so every existing call site keeps working unchanged.
const getKey = (domain = "fidha-otp-v1") => {
  const explicit = process.env.OTP_ENCRYPTION_KEY;
  if (explicit) {
    const buf = Buffer.from(explicit, explicit.length === 64 ? "hex" : "base64");
    if (buf.length !== 32) {
      throw new Error("OTP_ENCRYPTION_KEY must decode to exactly 32 bytes");
    }
    return buf;
  }

  const base = process.env.JWT_SECRET;
  if (!base) {
    throw new Error("Set OTP_ENCRYPTION_KEY or JWT_SECRET to encrypt secrets");
  }
  return Buffer.from(crypto.hkdfSync("sha256", Buffer.from(base), Buffer.alloc(0), domain, 32));
};

export const seal = (plaintext, domain) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, getKey(domain), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${ct.toString("base64")}`;
};

export const open = (sealed, domain) => {
  const [version, ivB64, tagB64, ctB64] = String(sealed).split(":");
  if (version !== "v1" || !ivB64 || !tagB64 || !ctB64) {
    throw new Error("malformed sealed value");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, getKey(domain), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
};

// Constant-time comparison so a verify endpoint can't be used as a timing oracle.
export const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};
