import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const isConfigured = jest.fn(() => true);
const verifyIdToken = jest.fn();
jest.unstable_mockModule("../src/services/push/providers/firebase.js", () => ({
  isConfigured,
  verifyIdToken,
  send: jest.fn(async () => ({ skipped: true, successCount: 0, failureCount: 0, invalidTokens: [] })),
  projectId: () => "test-project",
  MULTICAST_LIMIT: 500,
  name: "firebase",
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { provisionUser } = await import("../src/services/authService.js");

const app = createApp();
const GOOGLE_ID = "109876543210987654321";

const googleClaims = (overrides = {}) => ({
  uid: "firebase-uid-1",
  email: "asha@gmail.com",
  email_verified: true,
  name: "Asha Menon",
  firebase: { sign_in_provider: "google.com", identities: { "google.com": [GOOGLE_ID] } },
  ...overrides,
});

const googleSignIn = (body = { idToken: "token" }) => request(app).post("/api/auth/google").send(body);
const complete = (signupToken, extra = {}) =>
  request(app)
    .post("/api/auth/signup/complete")
    .send({ signupToken, name: "Asha", role: "user", ...extra });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(() => {
  isConfigured.mockReturnValue(true);
  verifyIdToken.mockReset();
  verifyIdToken.mockResolvedValue(googleClaims());
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("POST /api/auth/google", () => {
  it("gives a new Google account a signup token with its name and email to prefill", async () => {
    const res = await googleSignIn().expect(200);

    expect(res.body.isNewUser).toBe(true);
    expect(res.body.signupToken).toBeDefined();
    expect(res.body.token).toBeUndefined();
    expect(res.body.name).toBe("Asha Menon");
    expect(res.body.email).toBe("asha@gmail.com");
  });

  it("creates a phoneless account with the Google email and a wallet on signup", async () => {
    const verified = await googleSignIn().expect(200);
    const res = await complete(verified.body.signupToken, { email: "typed@example.com" }).expect(201);

    expect(res.body.token).toBeDefined();
    expect(res.body.user.phone).toBeNull();
    // The verified Google address wins over whatever the client sent.
    expect(res.body.user.email).toBe("asha@gmail.com");

    const user = await User.findById(res.body.user.id);
    expect(user.googleId).toBe(GOOGLE_ID);
    expect(user.phoneVerifiedAt).toBeUndefined();
    expect(res.body.user.signInMethod).toBe("google");
    expect(await Wallet.exists({ userId: user._id })).toBeTruthy();
  });

  it("signs a returning Google account straight in", async () => {
    const verified = await googleSignIn().expect(200);
    const created = await complete(verified.body.signupToken).expect(201);

    const res = await googleSignIn().expect(200);
    expect(res.body.isNewUser).toBe(false);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.id).toBe(created.body.user.id);
  });

  it("never matches a phone account on email", async () => {
    await provisionUser({ phone: "+917869088589", name: "Other", role: "user", email: "asha@gmail.com" });

    const verified = await googleSignIn().expect(200);
    expect(verified.body.isNewUser).toBe(true);

    // The address is taken, so the new account goes without one instead of failing.
    const res = await complete(verified.body.signupToken).expect(201);
    expect(res.body.user.email).toBeNull();
  });

  it("drops an unverified Google email", async () => {
    verifyIdToken.mockResolvedValue(googleClaims({ email_verified: false }));
    const verified = await googleSignIn().expect(200);
    expect(verified.body.email).toBeNull();

    const res = await complete(verified.body.signupToken).expect(201);
    expect(res.body.user.email).toBeNull();
  });

  it("refuses a second signup with the same Google account", async () => {
    const v1 = await googleSignIn().expect(200);
    const v2 = await googleSignIn().expect(200);
    await complete(v1.body.signupToken).expect(201);
    await complete(v2.body.signupToken).expect(409);
  });

  it("lets a deleted Google account sign up again as a new one", async () => {
    const verified = await googleSignIn().expect(200);
    const created = await complete(verified.body.signupToken).expect(201);
    await request(app)
      .delete("/api/auth/me")
      .set("Authorization", `Bearer ${created.body.token}`)
      .expect(204);

    const again = await googleSignIn().expect(200);
    expect(again.body.isNewUser).toBe(true);
  });

  it("rejects a token Firebase won't verify", async () => {
    verifyIdToken.mockRejectedValue(new Error("auth/id-token-expired"));
    await googleSignIn().expect(401);
  });

  it("rejects a Firebase token that isn't a Google sign-in", async () => {
    verifyIdToken.mockResolvedValue(
      googleClaims({ firebase: { sign_in_provider: "password", identities: { email: ["asha@gmail.com"] } } })
    );
    await googleSignIn().expect(401);
  });

  it("requires an idToken", async () => {
    await googleSignIn({}).expect(400);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it("answers 503 when Firebase isn't configured", async () => {
    isConfigured.mockReturnValue(false);
    await googleSignIn().expect(503);
  });

  it("does not accept a Google signup token as a session", async () => {
    const verified = await googleSignIn().expect(200);
    await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${verified.body.signupToken}`)
      .expect(401);
  });

  it("leaves phone accounts requiring a phone", async () => {
    await expect(User.create({ name: "No phone", role: "user" })).rejects.toThrow(/phone is required/);
  });
});

describe("POST /api/auth/apple", () => {
  const APPLE_ID = "001234.abcdef0123456789.0420";
  const appleClaims = (overrides = {}) => ({
    uid: "firebase-uid-apple",
    email: "x7k2@privaterelay.appleid.com",
    email_verified: true,
    firebase: { sign_in_provider: "apple.com", identities: { "apple.com": [APPLE_ID] } },
    ...overrides,
  });
  const appleSignIn = (body = { idToken: "token" }) => request(app).post("/api/auth/apple").send(body);

  beforeEach(() => {
    verifyIdToken.mockResolvedValue(appleClaims());
  });

  it("creates a phoneless Apple account and signs it straight in next time", async () => {
    const verified = await appleSignIn().expect(200);
    expect(verified.body.isNewUser).toBe(true);
    // Apple never puts the name in the token.
    expect(verified.body.name).toBeNull();
    expect(verified.body.email).toBe("x7k2@privaterelay.appleid.com");

    const created = await complete(verified.body.signupToken).expect(201);
    expect(created.body.user.phone).toBeNull();
    expect(created.body.user.signInMethod).toBe("apple");
    expect((await User.findById(created.body.user.id)).appleId).toBe(APPLE_ID);

    const again = await appleSignIn().expect(200);
    expect(again.body.isNewUser).toBe(false);
    expect(again.body.user.id).toBe(created.body.user.id);
  });

  it("does not accept a Google token on the Apple endpoint, or the reverse", async () => {
    verifyIdToken.mockResolvedValue(googleClaims());
    await appleSignIn().expect(401);

    verifyIdToken.mockResolvedValue(appleClaims());
    await googleSignIn().expect(401);
  });

  it("keeps Google and Apple accounts with the same email apart", async () => {
    verifyIdToken.mockResolvedValue(googleClaims({ email: "same@example.com" }));
    const google = await complete((await googleSignIn().expect(200)).body.signupToken).expect(201);

    verifyIdToken.mockResolvedValue(appleClaims({ email: "same@example.com" }));
    const apple = await appleSignIn().expect(200);
    expect(apple.body.isNewUser).toBe(true);
    const created = await complete(apple.body.signupToken).expect(201);
    expect(created.body.user.id).not.toBe(google.body.user.id);
    expect(created.body.user.email).toBeNull();
  });

  it("refuses a second signup with the same Apple account", async () => {
    const v1 = await appleSignIn().expect(200);
    const v2 = await appleSignIn().expect(200);
    await complete(v1.body.signupToken).expect(201);
    await complete(v2.body.signupToken).expect(409);
  });

  it("lets a deleted Apple account sign up again as a new one", async () => {
    const created = await complete((await appleSignIn().expect(200)).body.signupToken).expect(201);
    await request(app)
      .delete("/api/auth/me")
      .set("Authorization", `Bearer ${created.body.token}`)
      .expect(204);

    expect((await appleSignIn().expect(200)).body.isNewUser).toBe(true);
  });

  it("still accepts a Google signup token in the pre-Apple format", async () => {
    const auth = await import("../src/services/authService.js");
    const jwt = (await import("jsonwebtoken")).default;
    const legacy = jwt.sign(
      { google: { id: "legacy-google-id", email: null }, purpose: "signup" },
      process.env.JWT_SECRET,
      { expiresIn: "15m" }
    );
    expect(auth.verifySignupToken(legacy).social.provider).toBe("google");
    const created = await complete(legacy).expect(201);
    expect(created.body.user.signInMethod).toBe("google");
  });
});
