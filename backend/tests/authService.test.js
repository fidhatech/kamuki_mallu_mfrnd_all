import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import User from "../src/models/User.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
import AuthAuditLog from "../src/models/AuthAuditLog.js";
import Media from "../src/models/Media.js";
import {
  hashPassword,
  comparePassword,
  signToken,
  verifyToken,
  signSignupToken,
  verifySignupToken,
  provisionUser,
  resolveVerifiedPhone,
  completeSignup,
  loginAdmin,
  bootstrapAdmin,
  updateOwnProfile,
  resetLoginThrottle,
} from "../src/services/authService.js";
import { AppError } from "../src/utils/AppError.js";

const PHONE = "+919000000100";

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(() => {
  delete process.env.ADMIN_BOOTSTRAP_EMAIL;
  delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("password hashing", () => {
  it("hashes and verifies a matching password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await comparePassword("correct horse battery staple", hash)).toBe(true);
  });

  it("rejects a non-matching password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(await comparePassword("wrong password", hash)).toBe(false);
  });
});

describe("session tokens", () => {
  it("signs and verifies a round trip", () => {
    const payload = verifyToken(signToken({ id: "abc123", role: "user" }));
    expect(payload.sub).toBe("abc123");
    expect(payload.role).toBe("user");
  });

  it("throws on a tampered token", () => {
    expect(() => verifyToken(`${signToken({ id: "abc123", role: "user" })}tampered`)).toThrow();
  });
});

describe("signup tokens", () => {
  it("round-trips the verified phone", () => {
    expect(verifySignupToken(signSignupToken(PHONE)).phone).toBe(PHONE);
  });

  // The important one: a signup token proves control of a phone but grants no session.
  it("is rejected by verifyToken, so it cannot reach authenticated routes", () => {
    expect(() => verifyToken(signSignupToken(PHONE))).toThrow(/not a session token/);
  });

  it("rejects a session token where a signup token is expected", () => {
    expect(() => verifySignupToken(signToken({ id: "abc", role: "user" }))).toThrow(AppError);
  });

  it("rejects garbage", () => {
    expect(() => verifySignupToken("nonsense")).toThrow(/invalid or expired/);
  });
});

describe("provisionUser", () => {
  it("creates a wallet for a plain user and no provider profile", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    expect(await Wallet.findOne({ userId: user._id })).toBeTruthy();
    expect(await ServiceProviderProfile.findOne({ userId: user._id })).toBeNull();
    expect(user.phoneVerifiedAt).toBeTruthy();
  });

  it("creates both a wallet and a profile for a service provider", async () => {
    const user = await provisionUser({ phone: PHONE, name: "B", role: "service_provider" });
    expect(await Wallet.findOne({ userId: user._id })).toBeTruthy();
    expect(await ServiceProviderProfile.findOne({ userId: user._id })).toBeTruthy();
  });
});

describe("resolveVerifiedPhone", () => {
  it("returns a signup token when the phone has no account", async () => {
    const result = await resolveVerifiedPhone({ phone: PHONE, isBypass: false });
    expect(result.isNewUser).toBe(true);
    expect(result.signupToken).toBeDefined();
    expect(result.token).toBeUndefined();
  });

  it("returns a session when the phone already has an account", async () => {
    await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const result = await resolveVerifiedPhone({ phone: PHONE, isBypass: false });

    expect(result.isNewUser).toBe(false);
    expect(verifyToken(result.token).role).toBe("user");
  });

  it("does not write an audit row for an ordinary login", async () => {
    await provisionUser({ phone: PHONE, name: "A", role: "user" });
    await resolveVerifiedPhone({ phone: PHONE, isBypass: false });
    expect(await AuthAuditLog.countDocuments()).toBe(0);
  });
});

describe("completeSignup", () => {
  it("creates the account and returns a session", async () => {
    const { token, user } = await completeSignup({
      signupToken: signSignupToken(PHONE),
      name: "Asha",
      role: "user",
    });

    expect(user).toMatchObject({ phone: PHONE, name: "Asha", role: "user" });
    expect(verifyToken(token).sub).toBe(user.id);
  });

  it("stores an optional email as profile data", async () => {
    const { user } = await completeSignup({
      signupToken: signSignupToken(PHONE),
      name: "Asha",
      role: "user",
      email: "Asha@Example.com",
    });
    expect(user.email).toBe("asha@example.com");
  });

  it("rejects an invalid role", async () => {
    await expect(
      completeSignup({ signupToken: signSignupToken(PHONE), name: "A", role: "admin" })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a blank name", async () => {
    await expect(
      completeSignup({ signupToken: signSignupToken(PHONE), name: "   ", role: "user" })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("409s if the number already has an account", async () => {
    await provisionUser({ phone: PHONE, name: "A", role: "user" });
    await expect(
      completeSignup({ signupToken: signSignupToken(PHONE), name: "B", role: "user" })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("rejects a session token used as a signup token", async () => {
    await expect(
      completeSignup({ signupToken: signToken({ id: "x", role: "user" }), name: "A", role: "user" })
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("updateOwnProfile", () => {
  const makeMedia = (ownerId, overrides = {}) =>
    Media.create({
      ownerId,
      kind: "profile_photo",
      s3Key: `profile/${ownerId}/${Date.now()}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 1000,
      status: "uploaded",
      ...overrides,
    });

  // The whole point: a plain `user` has no ServiceProviderProfile at all, so this
  // account-level field is the only place they can have a photo.
  it("sets the photo on a plain user account", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const media = await makeMedia(user._id);

    const updated = await updateOwnProfile(user._id, { profilePhotoId: media._id.toString() });
    expect(updated.profilePhotoId).toBe(media._id.toString());
    expect((await User.findById(user._id)).profilePhotoId.toString()).toBe(media._id.toString());
  });

  it("404s on an unknown media id", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    await expect(
      updateOwnProfile(user._id, { profilePhotoId: "6aa7c5ae3fabf3d339cc4eb2" })
    ).rejects.toMatchObject({ status: 404 });
  });

  it("403s media owned by someone else", async () => {
    const owner = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const stranger = await provisionUser({ phone: "+919000000101", name: "B", role: "user" });
    const media = await makeMedia(owner._id);

    await expect(
      updateOwnProfile(stranger._id, { profilePhotoId: media._id.toString() })
    ).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a media row of the wrong kind", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const media = await makeMedia(user._id, { kind: "voice_sample", s3Key: `voice/${user._id}/a.mp3` });

    await expect(
      updateOwnProfile(user._id, { profilePhotoId: media._id.toString() })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an unconfirmed upload", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const media = await makeMedia(user._id, { status: "pending" });

    await expect(
      updateOwnProfile(user._id, { profilePhotoId: media._id.toString() })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("sets a plain user's date of birth", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const updated = await updateOwnProfile(user._id, { dateOfBirth: "2000-01-01" });
    expect(updated.dateOfBirth).toBe("2000-01-01");
    expect(updated.profileComplete).toBe(false); // still no photo
  });

  it("reports profileComplete once a user has both a DOB and a photo", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const media = await makeMedia(user._id);
    await updateOwnProfile(user._id, { dateOfBirth: "2000-01-01" });
    const updated = await updateOwnProfile(user._id, { profilePhotoId: media._id.toString() });
    expect(updated.profileComplete).toBe(true);
  });

  it("rejects a date of birth under the minimum age", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    const tooYoung = new Date();
    tooYoung.setFullYear(tooYoung.getFullYear() - 10);

    await expect(
      updateOwnProfile(user._id, { dateOfBirth: tooYoung.toISOString() })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects when neither field is given", async () => {
    const user = await provisionUser({ phone: PHONE, name: "A", role: "user" });
    await expect(updateOwnProfile(user._id, {})).rejects.toMatchObject({ status: 400 });
  });
});

describe("loginAdmin", () => {
  beforeEach(() => resetLoginThrottle());

  const makeAdmin = async () =>
    User.create({
      email: "admin@fidha.test",
      passwordHash: await hashPassword("s3cret"),
      name: "Admin",
      role: "admin",
    });

  it("issues a token for correct admin credentials", async () => {
    await makeAdmin();
    const { token, user } = await loginAdmin({ email: "admin@fidha.test", password: "s3cret" });

    expect(user.role).toBe("admin");
    expect(verifyToken(token).role).toBe("admin");
  });

  it("is case-insensitive on email", async () => {
    await makeAdmin();
    await expect(
      loginAdmin({ email: "ADMIN@FIDHA.TEST", password: "s3cret" })
    ).resolves.toBeDefined();
  });

  it("rejects a wrong password and says how many tries are left", async () => {
    await makeAdmin();
    await expect(
      loginAdmin({ email: "admin@fidha.test", password: "nope" })
    ).rejects.toMatchObject({ status: 401, code: "WRONG_PASSWORD", details: { attemptsLeft: 4 } });
  });

  it("says when no account uses the email", async () => {
    await expect(
      loginAdmin({ email: "ghost@fidha.test", password: "s3cret" })
    ).rejects.toMatchObject({ status: 401, code: "NO_ACCOUNT" });
  });

  it("says which field is missing", async () => {
    await expect(loginAdmin({ email: "admin@fidha.test", password: "" })).rejects.toMatchObject({
      status: 400,
      code: "MISSING_FIELDS",
      message: "Enter your password.",
    });
  });

  // A non-admin must not be able to use the password path even if a hash somehow exists.
  it("refuses a non-admin account", async () => {
    await User.create({
      phone: PHONE,
      email: "user@fidha.test",
      passwordHash: await hashPassword("s3cret"),
      name: "U",
      role: "user",
    });

    await expect(
      loginAdmin({ email: "user@fidha.test", password: "s3cret" })
    ).rejects.toMatchObject({ status: 403, code: "NOT_ADMIN" });
  });

  // The specific messages above are only safe because guessing is capped.
  it("pauses an email after five wrong passwords, even with the right one", async () => {
    await makeAdmin();
    for (let i = 0; i < 5; i++) {
      await expect(loginAdmin({ email: "admin@fidha.test", password: "nope", ip: "203.0.113.1" })).rejects.toMatchObject({
        code: "WRONG_PASSWORD",
      });
    }
    await expect(
      loginAdmin({ email: "admin@fidha.test", password: "s3cret", ip: "203.0.113.2" })
    ).rejects.toMatchObject({ status: 429, code: "TOO_MANY_ATTEMPTS" });
  });

  it("caps failures per IP so emails can't be probed endlessly", async () => {
    for (let i = 0; i < 20; i++) {
      await expect(loginAdmin({ email: `ghost${i}@fidha.test`, password: "x", ip: "203.0.113.9" })).rejects.toMatchObject({
        code: "NO_ACCOUNT",
      });
    }
    await expect(
      loginAdmin({ email: "ghost-next@fidha.test", password: "x", ip: "203.0.113.9" })
    ).rejects.toMatchObject({ status: 429, code: "TOO_MANY_ATTEMPTS" });
  });

  it("clears the email's count after a successful sign-in", async () => {
    await makeAdmin();
    for (let i = 0; i < 4; i++) {
      await loginAdmin({ email: "admin@fidha.test", password: "nope" }).catch(() => {});
    }
    await loginAdmin({ email: "admin@fidha.test", password: "s3cret" });
    await expect(loginAdmin({ email: "admin@fidha.test", password: "nope" })).rejects.toMatchObject({
      details: { attemptsLeft: 4 },
    });
  });

  it("writes an admin_login audit row", async () => {
    await makeAdmin();
    await loginAdmin({ email: "admin@fidha.test", password: "s3cret", ip: "198.51.100.9" });
    expect(await AuthAuditLog.countDocuments({ action: "admin_login" })).toBe(1);
  });
});

describe("bootstrapAdmin", () => {
  it("does nothing when not configured", async () => {
    expect(await bootstrapAdmin()).toMatchObject({ created: false });
    expect(await User.countDocuments()).toBe(0);
  });

  it("creates the first admin from env vars", async () => {
    process.env.ADMIN_BOOTSTRAP_EMAIL = "boot@fidha.test";
    process.env.ADMIN_BOOTSTRAP_PASSWORD = "bootpass";

    expect(await bootstrapAdmin()).toMatchObject({ created: true });
    const admin = await User.findOne({ role: "admin" }).select("+passwordHash");
    expect(admin.email).toBe("boot@fidha.test");
    expect(await comparePassword("bootpass", admin.passwordHash)).toBe(true);
  });

  it("is idempotent — never creates a second admin", async () => {
    process.env.ADMIN_BOOTSTRAP_EMAIL = "boot@fidha.test";
    process.env.ADMIN_BOOTSTRAP_PASSWORD = "bootpass";

    await bootstrapAdmin();
    expect(await bootstrapAdmin()).toMatchObject({ created: false, reason: "admin already exists" });
    expect(await User.countDocuments({ role: "admin" })).toBe(1);
  });

  it("produces an admin that can actually log in", async () => {
    process.env.ADMIN_BOOTSTRAP_EMAIL = "boot@fidha.test";
    process.env.ADMIN_BOOTSTRAP_PASSWORD = "bootpass";
    await bootstrapAdmin();

    await expect(
      loginAdmin({ email: "boot@fidha.test", password: "bootpass" })
    ).resolves.toHaveProperty("token");
  });
});
