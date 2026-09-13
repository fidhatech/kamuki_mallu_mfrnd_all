import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms,
  sendWhatsApp,
}));

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { default: Content } = await import("../src/models/Content.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: AuthAuditLog } = await import("../src/models/AuthAuditLog.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let userToken;

const makeMedia = (ownerId, kind) =>
  Media.create({
    ownerId,
    kind,
    s3Key: `${kind}/${ownerId}/${Math.random()}`,
    mimeType: kind === "voice_sample" ? "audio/mpeg" : "image/jpeg",
    sizeBytes: 10,
    status: "uploaded",
  });

const makeCreator = async (displayName = "Live One") => {
  const account = await provisionUser({ phone: uniquePhone(), name: displayName, role: "service_provider" });
  const [photo, sample] = await Promise.all([
    makeMedia(account._id, "profile_photo"),
    makeMedia(account._id, "voice_sample"),
  ]);
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    { displayName, profilePhotoId: photo._id, "verification.voiceSampleId": sample._id },
    { upsert: true }
  );
  return { account };
};

const makePost = async (creatorId) => {
  const media = await makeMedia(creatorId, "content");
  return Content.create({ creatorId, mediaIds: [media._id], caption: "hi" });
};

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("POST /api/admin/creators/bulk-suspend", () => {
  it("suspends every id and reports success", async () => {
    const { account: a } = await makeCreator("A");
    const { account: b } = await makeCreator("B");

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [a._id.toString(), b._id.toString()],
      reason: "policy sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded.sort()).toEqual([a._id.toString(), b._id.toString()].sort());
    expect(res.body.failed).toEqual([]);
    expect((await ServiceProviderProfile.findOne({ userId: a._id })).verification.state).toBe("rejected");
    expect((await ServiceProviderProfile.findOne({ userId: b._id })).verification.state).toBe("rejected");
  });

  it("reports a partial failure without failing the whole batch", async () => {
    const { account: a } = await makeCreator("A");

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [a._id.toString(), "64b7f9f9f9f9f9f9f9f9f9f9"],
      reason: "policy sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect(res.body.failed).toHaveLength(1);
    expect(res.body.failed[0].id).toBe("64b7f9f9f9f9f9f9f9f9f9f9");
  });

  it("400s an empty or missing ids array, and requires a reason", async () => {
    expect((await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [], reason: "x" })).status).toBe(400);
    expect((await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ reason: "x" })).status).toBe(400);
    const { account } = await makeCreator();
    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [account._id.toString()] })).status
    ).toBe(400);
  });

  it("writes one audit row for the whole batch", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [account._id.toString()],
      reason: "policy sweep",
    });

    const rows = await AuthAuditLog.find({ action: "admin_bulk_suspend_creator" });
    expect(rows).toHaveLength(1);
    expect(rows[0].meta.succeeded).toEqual([account._id.toString()]);
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [], reason: "x" })).status).toBe(403);
  });
});

describe("POST /api/admin/creators/bulk-restore", () => {
  it("restores every id", async () => {
    const { account: a } = await makeCreator("A");
    await asAdmin(request(app).post(`${BASE}/creators/${a._id}/suspend`)).send({ reason: "x" });

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-restore`)).send({
      ids: [a._id.toString()],
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect((await ServiceProviderProfile.findOne({ userId: a._id })).verification.state).toBe("approved");
  });
});

describe("POST /api/admin/content/bulk-takedown", () => {
  it("takes down every id and reports success", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);
    const b = await makePost(account._id);

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-takedown`)).send({
      ids: [a._id.toString(), b._id.toString()],
      reason: "sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded.sort()).toEqual([a._id.toString(), b._id.toString()].sort());
    expect((await Content.findById(a._id)).moderationState).toBe("rejected");
  });

  it("reports a partial failure for an unknown id", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-takedown`)).send({
      ids: [a._id.toString(), "64b7f9f9f9f9f9f9f9f9f9f9"],
      reason: "sweep",
    });

    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect(res.body.failed).toHaveLength(1);
  });

  it("400s a missing reason instead of reporting every item as failed", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-takedown`)).send({
      ids: [a._id.toString()],
    });

    expect(res.status).toBe(400);
  });
});

describe("POST /api/admin/content/bulk-restore", () => {
  it("restores every id", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);
    await asAdmin(request(app).post(`${BASE}/content/${a._id}/takedown`)).send({ reason: "x" });

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-restore`)).send({
      ids: [a._id.toString()],
    });

    expect(res.status).toBe(200);
    expect((await Content.findById(a._id)).moderationState).toBe("approved");
  });
});
