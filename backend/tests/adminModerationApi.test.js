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
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { default: Content } = await import("../src/models/Content.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { hashPassword, provisionUser, signToken } = await import(
  "../src/services/authService.js"
);
const { applyTransaction } = await import("../src/services/walletService.js");

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let userToken;
let user;

const makeMedia = (ownerId, kind) =>
  Media.create({
    ownerId,
    kind,
    s3Key: `${kind}/${ownerId}/${Math.random()}`,
    mimeType: kind === "voice_sample" ? "audio/mpeg" : "image/jpeg",
    sizeBytes: 10,
    status: "uploaded",
    moderationState: "pending",
  });

const makePendingCreator = async () => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Hopeful",
    role: "service_provider",
  });
  const [photo, sample] = await Promise.all([
    makeMedia(account._id, "profile_photo"),
    makeMedia(account._id, "voice_sample"),
  ]);
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      displayName: "Hopeful",
      profilePhotoId: photo._id,
      "verification.state": "pending",
      "verification.voiceSampleId": sample._id,
    },
    { upsert: true }
  );
  return { account, photo, sample };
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

  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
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

describe("creator verification queue", () => {
  it("lists creators waiting for review with their voice sample", async () => {
    const { account, sample } = await makePendingCreator();

    const res = await asAdmin(request(app).get(`${BASE}/creators/pending`));

    expect(res.status).toBe(200);
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0]).toMatchObject({
      userId: account._id.toString(),
      displayName: "Hopeful",
    });
    expect(res.body.creators[0].verification.voiceSampleId).toBe(sample._id.toString());
  });

  it("omits creators who are not pending", async () => {
    const { account } = await makePendingCreator();
    await ServiceProviderProfile.updateOne(
      { userId: account._id },
      { "verification.state": "approved" }
    );

    const res = await asAdmin(request(app).get(`${BASE}/creators/pending`));
    expect(res.body.creators).toEqual([]);
  });

  it("403s a non-admin and 401s an anonymous caller", async () => {
    expect((await asUser(request(app).get(`${BASE}/creators/pending`))).status).toBe(403);
    expect((await request(app).get(`${BASE}/creators/pending`)).status).toBe(401);
  });
});

describe("approving a creator", () => {
  it("makes them discoverable and clears their media for viewing", async () => {
    const { account, photo, sample } = await makePendingCreator();

    const res = await asAdmin(request(app).post(`${BASE}/creators/${account._id}/approve`));

    expect(res.status).toBe(200);
    expect(res.body.verification.state).toBe("approved");

    // Without this, moderation deadlocks: media uploads as pending and nothing else moves it.
    expect((await Media.findById(photo._id)).moderationState).toBe("approved");
    expect((await Media.findById(sample._id)).moderationState).toBe("approved");

    const discovery = await asUser(request(app).get("/api/creators"));
    expect(discovery.body.creators).toHaveLength(1);
    expect(discovery.body.creators[0].profilePhotoUrl).toContain("https://s3.test/view/");
  });

  it("records who reviewed it and when", async () => {
    const { account } = await makePendingCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/approve`));

    const profile = await ServiceProviderProfile.findOne({ userId: account._id });
    expect(profile.verification.reviewedBy).toBeTruthy();
    expect(profile.verification.reviewedAt).toBeTruthy();
  });

  it("400s a malformed id and 404s an unknown creator", async () => {
    expect((await asAdmin(request(app).post(`${BASE}/creators/nope/approve`))).status).toBe(400);
    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/64b7f9f9f9f9f9f9f9f9f9f9/approve`)))
        .status
    ).toBe(404);
  });
});

describe("rejecting a creator", () => {
  it("requires a reason the creator can act on", async () => {
    const { account } = await makePendingCreator();

    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/${account._id}/reject`)).send({})).status
    ).toBe(400);
    expect(
      (
        await asAdmin(request(app).post(`${BASE}/creators/${account._id}/reject`)).send({
          reason: "   ",
        })
      ).status
    ).toBe(400);
  });

  it("rejects with the reason, and leaves them undiscoverable", async () => {
    const { account, photo } = await makePendingCreator();

    const res = await asAdmin(request(app).post(`${BASE}/creators/${account._id}/reject`)).send({
      reason: "voice sample was silent",
    });

    expect(res.body.verification.state).toBe("rejected");
    expect(res.body.verification.rejectionReason).toBe("voice sample was silent");
    expect((await Media.findById(photo._id)).moderationState).toBe("rejected");
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toEqual([]);
  });

  it("clears the reason when the creator is later approved", async () => {
    const { account } = await makePendingCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/reject`)).send({
      reason: "too quiet",
    });

    const res = await asAdmin(request(app).post(`${BASE}/creators/${account._id}/approve`));
    expect(res.body.verification.rejectionReason).toBeNull();
  });
});

describe("content moderation queue", () => {
  const makePost = async (creatorId) => {
    const media = await makeMedia(creatorId, "content");
    return Content.create({ creatorId, mediaIds: [media._id], caption: "hi" });
  };

  it("lists pending posts and publishes on approval", async () => {
    const { account } = await makePendingCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/approve`));
    const post = await makePost(account._id);

    const queue = await asAdmin(request(app).get(`${BASE}/content/pending`));
    expect(queue.body.content).toHaveLength(1);

    const res = await asAdmin(request(app).post(`${BASE}/content/${post._id}/approve`));

    expect(res.status).toBe(200);
    expect(res.body.moderationState).toBe("approved");
    expect(res.body.publishedAt).toBeTruthy();
    expect((await Media.findById(post.mediaIds[0])).moderationState).toBe("approved");

    // The user can now see it.
    const seen = await asUser(request(app).get(`/api/content/${post._id}`));
    expect(seen.status).toBe(200);
    expect(seen.body.media).toHaveLength(1);
  });

  it("keeps the original publishedAt when re-approved, so the feed does not reorder", async () => {
    const { account } = await makePendingCreator();
    const post = await makePost(account._id);

    const first = await asAdmin(request(app).post(`${BASE}/content/${post._id}/approve`));
    const second = await asAdmin(request(app).post(`${BASE}/content/${post._id}/approve`));

    expect(second.body.publishedAt).toBe(first.body.publishedAt);
  });

  it("updates the creator's content count on approval and rejection", async () => {
    const { account } = await makePendingCreator();
    const post = await makePost(account._id);

    await asAdmin(request(app).post(`${BASE}/content/${post._id}/approve`));
    expect(
      (await ServiceProviderProfile.findOne({ userId: account._id })).stats.contentCount
    ).toBe(1);

    await asAdmin(request(app).post(`${BASE}/content/${post._id}/reject`)).send({
      reason: "not allowed",
    });
    expect(
      (await ServiceProviderProfile.findOne({ userId: account._id })).stats.contentCount
    ).toBe(0);
  });

  it("unpublishes a rejected post and needs a reason", async () => {
    const { account } = await makePendingCreator();
    const post = await makePost(account._id);
    await asAdmin(request(app).post(`${BASE}/content/${post._id}/approve`));

    expect(
      (await asAdmin(request(app).post(`${BASE}/content/${post._id}/reject`)).send({})).status
    ).toBe(400);

    const res = await asAdmin(request(app).post(`${BASE}/content/${post._id}/reject`)).send({
      reason: "nudity",
    });

    expect(res.body.publishedAt).toBeNull();
    expect((await asUser(request(app).get(`/api/content/${post._id}`))).status).toBe(404);
  });

  it("404s an unknown post", async () => {
    expect(
      (await asAdmin(request(app).post(`${BASE}/content/64b7f9f9f9f9f9f9f9f9f9f9/approve`)))
        .status
    ).toBe(404);
  });
});

describe("GET /api/admin/stats", () => {
  it("reports platform totals", async () => {
    const { account } = await makePendingCreator();
    await applyTransaction(user._id, "seed", 500, "test");
    await applyTransaction(account._id, "call_credit", 40, "call-1");
    await applyTransaction(account._id, "chat_credit", 10, "chat-1");
    await Subscription.create({
      userId: user._id,
      creatorId: account._id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });

    const res = await asAdmin(request(app).get(`${BASE}/stats`));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      users: 1,
      creators: 1,
      approvedCreators: 0,
      pendingCreators: 1,
      activeSubscriptions: 1,
    });
    expect(res.body.creditsInCirculation).toBe(550);
    expect(res.body.creatorEarnings).toMatchObject({ calls: 40, chat: 10 });
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/stats`))).status).toBe(403);
  });
});
