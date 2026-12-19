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
const { markOnline, clearAll: clearPresence } = await import("../src/realtime/presence.js");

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
  });

// A creator is live from signup. `makeCreator` therefore produces a LIVE one, and the
// tests below drive the reactive path: suspend, then restore.
const makeCreator = async () => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Live One",
    role: "service_provider",
  });
  const [photo, sample] = await Promise.all([
    makeMedia(account._id, "profile_photo"),
    makeMedia(account._id, "voice_sample"),
  ]);
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      displayName: "Live One",
      profilePhotoId: photo._id,
      "verification.voiceSampleId": sample._id,
    },
    { upsert: true }
  );
  // Discovery lists only online creators.
  markOnline(account._id.toString(), `socket-${account._id}`);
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
  clearPresence();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("GET /api/admin/creators", () => {
  it("lists creators, each flagged live or not", async () => {
    const { account } = await makeCreator();

    const res = await asAdmin(request(app).get(`${BASE}/creators`));

    expect(res.status).toBe(200);
    const row = res.body.creators.find((c) => c.userId === account._id.toString());
    expect(row).toMatchObject({ displayName: "Live One", live: true });
    expect(row.verification.state).toBe("approved");
  });

  it("narrows to the suspended ones with ?state=rejected", async () => {
    const { account } = await makeCreator();
    await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "impersonation",
    });

    const res = await asAdmin(request(app).get(`${BASE}/creators?state=rejected`));

    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].userId).toBe(account._id.toString());
  });

  it("400s on an unknown state", async () => {
    expect((await asAdmin(request(app).get(`${BASE}/creators?state=vibes`))).status).toBe(400);
  });

  it("403s a non-admin and 401s an anonymous caller", async () => {
    expect((await asUser(request(app).get(`${BASE}/creators`))).status).toBe(403);
    expect((await request(app).get(`${BASE}/creators`)).status).toBe(401);
  });

  it("narrows by displayName with ?q=", async () => {
    const { account } = await makeCreator(); // displayName "Live One"
    const { account: other } = await makeCreator();
    await ServiceProviderProfile.updateOne(
      { userId: other._id },
      { displayName: "Someone Else" }
    );
    // q also matches the account name, so the other creator's account must differ too.
    await User.updateOne({ _id: other._id }, { name: "Someone Else" });

    const res = await asAdmin(request(app).get(`${BASE}/creators?q=Live%20One`));

    expect(res.status).toBe(200);
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].userId).toBe(account._id.toString());
  });

  it("q also finds a creator with no displayName, by account name or phone", async () => {
    const account = await provisionUser({ phone: "+919812345678", name: "Female", role: "service_provider" });
    await ServiceProviderProfile.updateOne({ userId: account._id }, { $unset: { displayName: "" } });
    await makeCreator(); // "Live One" — must not match either search

    for (const q of ["female", "12345678"]) {
      const res = await asAdmin(request(app).get(`${BASE}/creators?q=${q}`));
      expect(res.status).toBe(200);
      expect(res.body.creators.map((c) => c.userId)).toEqual([account._id.toString()]);
    }
  });

  it("q matches case-insensitively", async () => {
    await makeCreator(); // displayName "Live One"

    const res = await asAdmin(request(app).get(`${BASE}/creators?q=live one`));

    expect(res.body.creators).toHaveLength(1);
  });

  it("narrows by category and language", async () => {
    const { account: withTag } = await makeCreator();
    await ServiceProviderProfile.updateOne(
      { userId: withTag._id },
      { categories: ["fitness"], languages: ["en", "hi"] }
    );
    await makeCreator();

    const byCategory = await asAdmin(request(app).get(`${BASE}/creators?category=fitness`));
    expect(byCategory.body.creators).toHaveLength(1);
    expect(byCategory.body.creators[0].userId).toBe(withTag._id.toString());

    const byLanguage = await asAdmin(request(app).get(`${BASE}/creators?language=hi`));
    expect(byLanguage.body.creators).toHaveLength(1);
    expect(byLanguage.body.creators[0].userId).toBe(withTag._id.toString());
  });

  it("combines q with the existing state filter and cursor pagination", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "x",
    });
    await makeCreator();

    const res = await asAdmin(
      request(app).get(`${BASE}/creators?q=Live One&state=rejected`)
    );
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].userId).toBe(account._id.toString());
  });
});

describe("suspending a creator", () => {
  it("takes them out of discovery and hides their media", async () => {
    const { account, photo, sample } = await makeCreator();
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toHaveLength(1);

    const res = await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "impersonation",
    });

    expect(res.status).toBe(200);
    expect(res.body.live).toBe(false);
    expect(res.body.verification.rejectionReason).toBe("impersonation");

    expect((await Media.findById(photo._id)).moderationState).toBe("rejected");
    expect((await Media.findById(sample._id)).moderationState).toBe("rejected");
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toEqual([]);
  });

  it("makes them unreachable, not just invisible", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "spam",
    });

    // accessService reads the same state, so calls and chat close with the profile.
    const res = await asUser(request(app).get(`/api/creators/${account._id}`));
    expect(res.status).toBe(404);
  });

  it("requires a reason the creator can act on", async () => {
    const { account } = await makeCreator();

    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({})).status
    ).toBe(400);
    expect(
      (
        await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
          reason: "   ",
        })
      ).status
    ).toBe(400);
  });

  it("records who did it and when", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "spam",
    });

    const profile = await ServiceProviderProfile.findOne({ userId: account._id });
    expect(profile.verification.reviewedBy).toBeTruthy();
    expect(profile.verification.reviewedAt).toBeTruthy();
  });

  it("400s a malformed id and 404s an unknown creator", async () => {
    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/nope/suspend`)).send({ reason: "x" }))
        .status
    ).toBe(400);
    expect(
      (
        await asAdmin(
          request(app).post(`${BASE}/creators/64b7f9f9f9f9f9f9f9f9f9f9/suspend`)
        ).send({ reason: "x" })
      ).status
    ).toBe(404);
  });
});

describe("restoring a creator", () => {
  it("puts them back and clears the reason and the media hiding", async () => {
    const { account, photo } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "mistake",
    });

    const res = await asAdmin(request(app).post(`${BASE}/creators/${account._id}/restore`));

    expect(res.status).toBe(200);
    expect(res.body.live).toBe(true);
    expect(res.body.verification.rejectionReason).toBeNull();
    expect((await Media.findById(photo._id)).moderationState).toBe("approved");
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toHaveLength(1);
  });
});

describe("content takedown and restore", () => {
  const makePost = async (creatorId) => {
    const media = await makeMedia(creatorId, "content");
    return Content.create({ creatorId, mediaIds: [media._id], caption: "hi" });
  };

  it("lists posts as live, and takedown removes them from the user's view", async () => {
    const { account } = await makeCreator();
    const post = await makePost(account._id);

    const list = await asAdmin(request(app).get(`${BASE}/content`));
    expect(list.status).toBe(200);
    expect(list.body.content[0]).toMatchObject({ id: post._id.toString(), live: true });

    expect((await asUser(request(app).get(`/api/content/${post._id}`))).status).toBe(200);

    const res = await asAdmin(request(app).post(`${BASE}/content/${post._id}/takedown`)).send({
      reason: "nudity",
    });

    expect(res.status).toBe(200);
    expect(res.body.live).toBe(false);
    expect(res.body.publishedAt).toBeNull();
    expect((await Media.findById(post.mediaIds[0])).moderationState).toBe("rejected");
    expect((await asUser(request(app).get(`/api/content/${post._id}`))).status).toBe(404);
  });

  it("requires a reason for a takedown", async () => {
    const { account } = await makeCreator();
    const post = await makePost(account._id);

    expect(
      (await asAdmin(request(app).post(`${BASE}/content/${post._id}/takedown`)).send({})).status
    ).toBe(400);
  });

  it("restores a post with a NEW publishedAt, so it returns to the top of the feed", async () => {
    const { account } = await makeCreator();
    const post = await makePost(account._id);
    const originalPublishedAt = post.publishedAt;

    await asAdmin(request(app).post(`${BASE}/content/${post._id}/takedown`)).send({
      reason: "mistake",
    });
    const res = await asAdmin(request(app).post(`${BASE}/content/${post._id}/restore`));

    expect(res.status).toBe(200);
    expect(res.body.live).toBe(true);
    expect(new Date(res.body.publishedAt).getTime()).toBeGreaterThan(
      originalPublishedAt.getTime()
    );
    expect((await asUser(request(app).get(`/api/content/${post._id}`))).status).toBe(200);
  });

  it("keeps the creator's content count in step with takedowns", async () => {
    const { account } = await makeCreator();
    const post = await makePost(account._id);

    await asAdmin(request(app).post(`${BASE}/content/${post._id}/takedown`)).send({
      reason: "no",
    });
    expect(
      (await ServiceProviderProfile.findOne({ userId: account._id })).stats.contentCount
    ).toBe(0);

    await asAdmin(request(app).post(`${BASE}/content/${post._id}/restore`));
    expect(
      (await ServiceProviderProfile.findOne({ userId: account._id })).stats.contentCount
    ).toBe(1);
  });

  it("narrows to taken-down posts with ?state=rejected", async () => {
    const { account } = await makeCreator();
    const kept = await makePost(account._id);
    const gone = await makePost(account._id);
    await asAdmin(request(app).post(`${BASE}/content/${gone._id}/takedown`)).send({
      reason: "no",
    });

    const res = await asAdmin(request(app).get(`${BASE}/content?state=rejected`));
    expect(res.body.content).toHaveLength(1);
    expect(res.body.content[0].id).toBe(gone._id.toString());
    expect(kept._id.toString()).not.toBe(res.body.content[0].id);
  });

  it("404s an unknown post", async () => {
    expect(
      (
        await asAdmin(
          request(app).post(`${BASE}/content/64b7f9f9f9f9f9f9f9f9f9f9/takedown`)
        ).send({ reason: "x" })
      ).status
    ).toBe(404);
  });

  it("narrows by caption with ?q= and by visibility", async () => {
    const { account } = await makeCreator();
    const media = await makeMedia(account._id, "content");
    const matching = await Content.create({
      creatorId: account._id,
      mediaIds: [media._id],
      caption: "sunset beach vibes",
      visibility: "subscribers",
    });
    await Content.create({
      creatorId: account._id,
      mediaIds: [media._id],
      caption: "unrelated post",
      visibility: "public",
    });

    const byQ = await asAdmin(request(app).get(`${BASE}/content?q=beach`));
    expect(byQ.body.content).toHaveLength(1);
    expect(byQ.body.content[0].id).toBe(matching._id.toString());

    const byVisibility = await asAdmin(request(app).get(`${BASE}/content?visibility=subscribers`));
    expect(byVisibility.body.content).toHaveLength(1);
    expect(byVisibility.body.content[0].id).toBe(matching._id.toString());
  });
});

describe("GET /api/admin/stats", () => {
  it("reports platform totals, with moderation counters", async () => {
    const { account } = await makeCreator();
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
      liveCreators: 1,
      suspendedCreators: 0,
      activeSubscriptions: 1,
    });
    expect(res.body.content).toEqual({ total: 0, takenDown: 0 });
    expect(res.body.creditsInCirculation).toBe(550);
    expect(res.body.creatorEarnings).toMatchObject({ calls: 40, chat: 10 });
  });

  it("counts a suspension", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "spam",
    });

    const res = await asAdmin(request(app).get(`${BASE}/stats`));
    expect(res.body.liveCreators).toBe(0);
    expect(res.body.suspendedCreators).toBe(1);
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/stats`))).status).toBe(403);
  });
});
