import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// Three apps share this backend. A creator (female host) has one account that signs in to every
// app; a member (male) has a separate account per app. See src/utils/clientApp.js.

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-req-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({ sendSms, sendWhatsApp: jest.fn() }));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { signToken } = await import("../src/services/authService.js");
const { migrateMemberApps } = await import("../src/config/migrations.js");
const { socketAuthMiddleware } = await import("../src/realtime/socketAuth.js");
const { MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS } = await import("../src/utils/clientApp.js");

// While members temporarily share one account across apps, the per-app-member tests are skipped
// and the shared-account ones run instead; flipping the switch back swaps them.
const itPerApp = MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS ? it.skip : it;
const itShared = MEMBERS_SHARE_ACCOUNTS_ACROSS_APPS ? it : it.skip;

const app = createApp();
const PHONE = "+917869088589";

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(() => {
  sendSms.mockClear();
  delete process.env.LEGACY_CLIENT_APP;
  process.env.OTP_RESEND_COOLDOWN_SECONDS = "0";
  process.env.OTP_MAX_PER_PHONE_PER_HOUR = "100";
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

/** Phone + OTP from `clientApp`; returns the verify response body. */
const verifyFrom = async (clientApp, phone = PHONE) => {
  const req = request(app).post("/api/auth/otp/request").send({ phone });
  const challenge = await (clientApp ? req.set("X-App", clientApp) : req).expect(200);
  const code = sendSms.mock.calls.at(-1)[0].code;
  const verify = request(app).post("/api/auth/otp/verify").send({ challengeId: challenge.body.challengeId, code });
  return (await (clientApp ? verify.set("X-App", clientApp) : verify).expect(200)).body;
};

const signUp = (clientApp, signupToken, role, status = 201) =>
  request(app)
    .post("/api/auth/signup/complete")
    .set("X-App", clientApp)
    .send({ signupToken, name: "Test", role })
    .expect(status);

/** A full phone signup in `clientApp`; returns `{ token, user }`. */
const register = async (clientApp, role, phone = PHONE) => {
  const { signupToken } = await verifyFrom(clientApp, phone);
  return (await signUp(clientApp, signupToken, role)).body;
};

const me = (token, clientApp) => {
  const req = request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
  return clientApp ? req.set("X-App", clientApp) : req;
};

describe("a female host: one account in every app", () => {
  it("signs in to the other apps with the account she made in Kamuki", async () => {
    const created = await register("kamuki", "service_provider");
    expect(created.user.app).toBeNull();

    for (const other of ["mfrndhost", "mallufrnd"]) {
      const session = await verifyFrom(other);
      expect(session.isNewUser).toBe(false);
      expect(session.user.id).toBe(created.user.id);
      expect(session.user.role).toBe("service_provider");
      await me(session.token, other).expect(200);
    }
    expect(await User.countDocuments({ phone: PHONE })).toBe(1);
  });

  it("can't also sign up as a male account on that number in another app", async () => {
    await register("kamuki", "service_provider");
    // Signing in finds her host account, so a member signup token is never even issued…
    expect((await verifyFrom("mallufrnd")).isNewUser).toBe(false);
  });

  itPerApp("is refused on a number that already has a male account", async () => {
    await register("kamuki", "user");
    const { signupToken } = await verifyFrom("mfrndhost");
    const res = await signUp("mfrndhost", signupToken, "service_provider", 409);
    expect(res.body.error.code).toBe("MEMBER_CANNOT_HOST");
  });
});

describe("a male member: a separate account per app", () => {
  itPerApp("registers a new account when the same number signs in to another app", async () => {
    const kamuki = await register("kamuki", "user");
    expect(kamuki.user.app).toBe("kamuki");

    const second = await verifyFrom("mallufrnd");
    expect(second.isNewUser).toBe(true);
    const mallu = (await signUp("mallufrnd", second.signupToken, "user")).body;

    expect(mallu.user.id).not.toBe(kamuki.user.id);
    expect(mallu.user.app).toBe("mallufrnd");
    expect(await User.countDocuments({ phone: PHONE, role: "user" })).toBe(2);

    // …and each app signs in to its own account from then on.
    expect((await verifyFrom("kamuki")).user.id).toBe(kamuki.user.id);
    expect((await verifyFrom("mallufrnd")).user.id).toBe(mallu.user.id);
  });

  it("can be a member in the M FRND HOST app too", async () => {
    const res = await register("mfrndhost", "user");
    expect(res.user.app).toBe("mfrndhost");
  });

  it("refuses a second member account in the same app", async () => {
    const { signupToken } = await verifyFrom("kamuki");
    await signUp("kamuki", signupToken, "user");
    const res = await signUp("kamuki", signupToken, "user", 409);
    expect(res.body.error.code).toBe("ALREADY_REGISTERED");
  });

  itPerApp("can't use one app's session in another app", async () => {
    const { token } = await register("kamuki", "user");
    await me(token, "kamuki").expect(200);
    const res = await me(token, "mallufrnd").expect(401);
    expect(res.body.error.code).toBe("WRONG_APP");
  });

  itPerApp("can't connect a socket from another app", () => {
    const token = signToken({ id: "u1", role: "user", app: "kamuki" });
    const connect = (auth) => {
      let error;
      socketAuthMiddleware({ handshake: { auth: { token, ...auth } }, data: {} }, (err) => (error = err));
      return error;
    };
    expect(connect({ app: "kamuki" })).toBeUndefined();
    expect(connect({ app: "mallufrnd" })).toBeInstanceOf(Error);
  });
});

describe("a male member: one account in every app (temporary)", () => {
  itShared("signs in to the other apps with the account he made in Kamuki", async () => {
    const created = await register("kamuki", "user");

    for (const other of ["mallufrnd", "mfrndhost"]) {
      const session = await verifyFrom(other);
      expect(session.isNewUser).toBe(false);
      expect(session.user.id).toBe(created.user.id);
      await me(session.token, other).expect(200);
    }
    expect(await User.countDocuments({ phone: PHONE })).toBe(1);
  });

  itShared("uses one session in every app, REST and socket", async () => {
    const { token } = await register("kamuki", "user");
    for (const other of ["kamuki", "mallufrnd", "mfrndhost"]) await me(token, other).expect(200);

    let error;
    socketAuthMiddleware({ handshake: { auth: { token, app: "mfrndhost" } }, data: {} }, (err) => (error = err));
    expect(error).toBeUndefined();
  });

  itShared("refuses a second member account for the same number in another app", async () => {
    const { signupToken } = await verifyFrom("kamuki");
    await signUp("kamuki", signupToken, "user");
    const res = await signUp("mallufrnd", signupToken, "user", 409);
    expect(res.body.error.code).toBe("ALREADY_REGISTERED");
  });

  itShared("prefers this app's account when the number already has one per app", async () => {
    const kamuki = await User.create({ phone: PHONE, name: "K", role: "user", app: "kamuki" });
    const mallu = await User.create({ phone: PHONE, name: "M", role: "user", app: "mallufrnd" });
    expect((await verifyFrom("mallufrnd")).user.id).toBe(mallu.id);
    expect((await verifyFrom("kamuki")).user.id).toBe(kamuki.id);
    expect((await verifyFrom("mfrndhost")).user.id).toBe(kamuki.id); // none there: the oldest
  });
});

describe("old app builds and accounts from before the split", () => {
  it("counts a request with no X-App as the legacy app (Kamuki by default)", async () => {
    const { signupToken } = await verifyFrom(undefined);
    const res = await request(app)
      .post("/api/auth/signup/complete")
      .send({ signupToken, name: "Old build", role: "user" })
      .expect(201);
    expect(res.body.user.app).toBe("kamuki");
    await me(res.body.token).expect(200);
    await me(res.body.token, "kamuki").expect(200);
  });

  itPerApp("keeps an old token (no app in it) working in the legacy app only", async () => {
    const token = signToken({ id: "507f1f77bcf86cd799439011", role: "user" });
    await me(token, "mallufrnd").expect(401);
  });

  itPerApp("labels existing members with LEGACY_CLIENT_APP so they still sign in there", async () => {
    process.env.LEGACY_CLIENT_APP = "mallufrnd";
    const old = await User.collection.insertOne({ phone: PHONE, name: "Old", role: "user", createdAt: new Date() });

    expect(await migrateMemberApps()).toBe(1);
    expect(await migrateMemberApps()).toBe(0); // idempotent
    expect((await User.findById(old.insertedId)).app).toBe("mallufrnd");

    expect((await verifyFrom("mallufrnd")).user.id).toBe(old.insertedId.toString());
    expect((await verifyFrom("kamuki")).isNewUser).toBe(true);
  });

  it("rejects an unknown X-App", async () => {
    await request(app).post("/api/auth/otp/verify").set("X-App", "nope").send({ challengeId: "x", code: "1" });
    const challenge = await request(app).post("/api/auth/otp/request").send({ phone: PHONE }).expect(200);
    const code = sendSms.mock.calls.at(-1)[0].code;
    await request(app)
      .post("/api/auth/otp/verify")
      .set("X-App", "nope")
      .send({ challengeId: challenge.body.challengeId, code })
      .expect(400);
  });
});
