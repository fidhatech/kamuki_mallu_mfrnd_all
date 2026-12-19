import { describe, it, expect, beforeAll, beforeEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const deleteObject = jest.fn(async () => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  isConfigured: () => true,
  getSignedUploadUrl: jest.fn(),
  getSignedDownloadUrl: jest.fn(),
  objectExists: jest.fn(async () => true),
  deleteObject,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Device } = await import("../src/models/Device.js");
const { default: WithdrawalRequest } = await import("../src/models/WithdrawalRequest.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const auth = (user) => ({ Authorization: `Bearer ${signToken({ id: user._id, role: user.role })}` });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});
beforeEach(async () => {
  await clearTestDb();
  deleteObject.mockClear();
});
afterAll(closeTestDb);

describe("DELETE /api/auth/me", () => {
  it("anonymises a user, frees the phone and hides their media", async () => {
    const user = await provisionUser({ phone: "+919000000001", name: "Asha", role: "user" });
    await Media.create({
      ownerId: user._id,
      kind: "profile_photo",
      s3Key: "profile/a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
    });
    await Device.create({ userId: user._id, token: "tok-1", platform: "android" });

    await request(app).delete("/api/auth/me").set(auth(user)).expect(204);

    const after = await User.findById(user._id).lean();
    expect(after.name).toBe("Deleted user");
    expect(after.phone).toBeUndefined();
    expect(after.deletedAt).toBeInstanceOf(Date);
    expect((await Media.findOne({ ownerId: user._id })).deletedAt).toBeInstanceOf(Date);
    expect(await Device.countDocuments({ userId: user._id })).toBe(0);
    await new Promise((r) => setImmediate(r));
    expect(deleteObject).toHaveBeenCalledWith("profile/a.jpg");

    // The old token no longer resolves an account, and the number can sign up afresh.
    await request(app).get("/api/auth/me").set(auth(user)).expect(404);
    await request(app).delete("/api/auth/me").set(auth(user)).expect(404);
    const again = await provisionUser({ phone: "+919000000001", name: "Asha", role: "user" });
    expect(again._id.toString()).not.toBe(user._id.toString());
  });

  it("suspends and scrubs a creator's public profile", async () => {
    const creator = await provisionUser({ phone: "+919000000002", name: "Meera", role: "service_provider" });
    await ServiceProviderProfile.updateOne({ userId: creator._id }, { bio: "hello", displayName: "Meera" });

    await request(app).delete("/api/auth/me").set(auth(creator)).expect(204);

    const profile = await ServiceProviderProfile.findOne({ userId: creator._id }).lean();
    expect(profile.verification.state).toBe("rejected");
    expect(profile.displayName).toBe("Deleted user");
    expect(profile.bio).toBeUndefined();
  });

  it("refuses while a withdrawal is in flight", async () => {
    const creator = await provisionUser({ phone: "+919000000003", name: "Nila", role: "service_provider" });
    await WithdrawalRequest.collection.insertOne({ userId: creator._id, status: "pending" });

    await request(app).delete("/api/auth/me").set(auth(creator)).expect(409);
    expect((await User.findById(creator._id)).deletedAt).toBeUndefined();
  });

  it("requires a session", async () => {
    await request(app).delete("/api/auth/me").expect(401);
  });
});

describe("legal pages", () => {
  it("serves the privacy policy, account deletion and child safety pages", async () => {
    for (const path of ["/privacy", "/delete-account", "/child-safety"]) {
      const res = await request(app).get(path).redirects(1).expect(200);
      expect(res.headers["content-type"]).toMatch(/html/);
    }
  });
});
