import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import {
  connectTestReplSet,
  clearTestReplSet,
  closeTestReplSet,
} from "./helpers/testDbReplSet.js";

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
const { default: Content } = await import("../src/models/Content.js");
const { default: ContentUnlock } = await import("../src/models/ContentUnlock.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: Block } = await import("../src/models/Block.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");

const app = createApp();
const BASE = "/api/content";

let phoneSeq = 0;
const uniquePhone = () => `+9192${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;
let creator;
let creatorToken;

const makeCreator = async () => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    { "verification.state": "approved", displayName: "Aria", "pricing.subscriptionWeekly": 100 },
    { upsert: true }
  );
  return account;
};

const makeMedia = async (ownerId, kind = "content") =>
  Media.create({
    ownerId,
    kind,
    s3Key: `${kind}/${ownerId}/${Math.random()}`,
    mimeType: "image/jpeg",
    sizeBytes: 100,
    status: "uploaded",
    moderationState: "approved",
  });

beforeAll(async () => {
  await connectTestReplSet();
  await ContentUnlock.syncIndexes();
});

beforeEach(async () => {
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
  await applyTransaction(user._id, "seed", 1000, "test");

  creator = await makeCreator();
  creatorToken = signToken({ id: creator._id, role: "service_provider" });
});

afterEach(async () => {
  await clearTestReplSet();
});

afterAll(async () => {
  await closeTestReplSet();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);

const createPost = async (overrides = {}, owner = creator, token = creatorToken) => {
  const media = await makeMedia(owner._id);
  const res = await request(app)
    .post(BASE)
    .set("Authorization", `Bearer ${token}`)
    .send({ caption: "hello", mediaIds: [media._id.toString()], ...overrides });
  return res;
};

/** Posts are live from creation — moderation is reactive, so there is nothing to wait for. */
const publishedPost = async (overrides = {}) => {
  const res = await createPost(overrides);
  return res.body;
};

/** What an admin takedown does to a post. */
const takedown = (id) =>
  Content.findByIdAndUpdate(id, { moderationState: "rejected", publishedAt: null });

const subscribe = (userId = user._id, creatorId = creator._id) =>
  Subscription.create({
    userId,
    creatorId,
    status: "active",
    priceCredits: 100,
    startedAt: new Date(),
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
  });

describe("POST /api/content", () => {
  it("publishes the post immediately", async () => {
    const res = await createPost();

    expect(res.status).toBe(201);
    expect(res.body.moderationState).toBe("approved");
    expect(res.body.publishedAt).toBeTruthy();
    expect(res.body.visibility).toBe("public");
  });

  it("is visible to a user straight away, with no approval step", async () => {
    const res = await createPost();
    const seen = await asUser(request(app).get(`${BASE}/${res.body.id}`));

    expect(seen.status).toBe(200);
    expect(seen.body.entitled).toBe(true);
    expect(seen.body.media).toHaveLength(1);
  });

  it("counts towards the creator's content count on creation", async () => {
    await createPost();
    const profile = await ServiceProviderProfile.findOne({ userId: creator._id });
    expect(profile.stats.contentCount).toBe(1);
  });

  it("403s a user trying to post", async () => {
    const media = await makeMedia(user._id);
    const res = await asUser(request(app).post(BASE)).send({
      mediaIds: [media._id.toString()],
    });
    expect(res.status).toBe(403);
  });

  it("requires between 1 and 10 media", async () => {
    expect((await createPost({ mediaIds: [] })).status).toBe(400);

    const many = await Promise.all(
      Array.from({ length: 11 }, () => makeMedia(creator._id))
    );
    const res = await asCreator(request(app).post(BASE)).send({
      mediaIds: many.map((m) => m._id.toString()),
    });
    expect(res.status).toBe(400);
  });

  it("refuses media owned by someone else", async () => {
    const theirs = await makeMedia(user._id);
    const res = await asCreator(request(app).post(BASE)).send({
      mediaIds: [theirs._id.toString()],
    });
    expect(res.status).toBe(403);
  });

  it("refuses an unconfirmed upload", async () => {
    const pending = await makeMedia(creator._id);
    await Media.findByIdAndUpdate(pending._id, { status: "pending" });
    const res = await asCreator(request(app).post(BASE)).send({
      mediaIds: [pending._id.toString()],
    });
    expect(res.status).toBe(400);
  });

  it("requires a price for paid content", async () => {
    expect((await createPost({ visibility: "paid" })).status).toBe(400);
    expect((await createPost({ visibility: "paid", priceCredits: 0 })).status).toBe(400);
    expect((await createPost({ visibility: "paid", priceCredits: 2.5 })).status).toBe(400);
    expect(
      (await createPost({ visibility: "paid", priceCredits: 50 })).status
    ).toBe(201);
  });

  it("requires a duration for a timed unlock and forbids one for a permanent unlock", async () => {
    expect(
      (
        await createPost({
          visibility: "paid",
          priceCredits: 50,
          unlockMode: "timed",
        })
      ).status
    ).toBe(400);

    const timed = await createPost({
      visibility: "paid",
      priceCredits: 50,
      unlockMode: "timed",
      unlockDurationHours: 48,
    });
    expect(timed.status).toBe(201);
    expect(timed.body.unlockDurationHours).toBe(48);

    const permanent = await createPost({ visibility: "paid", priceCredits: 50 });
    expect(permanent.body.unlockMode).toBe("permanent");
    expect(permanent.body.unlockDurationHours).toBeNull();
  });

  it("rejects an unknown visibility and an over-long caption", async () => {
    expect((await createPost({ visibility: "friends" })).status).toBe(400);
    expect((await createPost({ caption: "x".repeat(2001) })).status).toBe(400);
  });
});

describe("GET /api/content/:id — entitlement", () => {
  it("gives everyone media URLs for public content", async () => {
    const post = await publishedPost();
    const res = await asUser(request(app).get(`${BASE}/${post.id}`));

    expect(res.status).toBe(200);
    expect(res.body.entitled).toBe(true);
    expect(res.body.media[0].url).toContain("https://s3.test/view/");
  });

  it("withholds every media URL from a non-subscriber on subscriber content", async () => {
    const post = await publishedPost({ visibility: "subscribers" });
    const res = await asUser(request(app).get(`${BASE}/${post.id}`));

    expect(res.status).toBe(200);
    expect(res.body.entitled).toBe(false);
    expect(res.body.reason).toBe("subscription_required");
    expect(res.body.media).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain("s3.test/view");
  });

  it("gives a subscriber the media", async () => {
    const post = await publishedPost({ visibility: "subscribers" });
    await subscribe();

    const res = await asUser(request(app).get(`${BASE}/${post.id}`));
    expect(res.body.entitled).toBe(true);
    expect(res.body.media).toHaveLength(1);
  });

  it("returns the preview image to a user who has not unlocked paid content", async () => {
    const preview = await makeMedia(creator._id);
    const post = await publishedPost({
      visibility: "paid",
      priceCredits: 50,
      previewMediaId: preview._id.toString(),
    });

    const res = await asUser(request(app).get(`${BASE}/${post.id}`));

    expect(res.body.entitled).toBe(false);
    expect(res.body.reason).toBe("unlock_required");
    expect(res.body.priceCredits).toBe(50);
    expect(res.body.media).toEqual([]);
    expect(res.body.preview.url).toContain("https://s3.test/view/");
  });

  it("always shows the creator their own content in full, even after a takedown", async () => {
    const created = await createPost({ visibility: "paid", priceCredits: 50 });
    await takedown(created.body.id);

    const res = await asCreator(request(app).get(`${BASE}/${created.body.id}`));

    expect(res.status).toBe(200);
    expect(res.body.entitled).toBe(true);
    expect(res.body.media).toHaveLength(1);
  });

  it("makes a post an admin took down indistinguishable from one that never existed", async () => {
    const created = await createPost();
    await takedown(created.body.id);

    const res = await asUser(request(app).get(`${BASE}/${created.body.id}`));
    expect(res.status).toBe(404);
  });

  it("hides content from a blocked user", async () => {
    const post = await publishedPost();
    await Block.create({ blockerId: creator._id, blockedId: user._id });

    const res = await asUser(request(app).get(`${BASE}/${post.id}`));
    expect(res.status).toBe(403);
  });

  it("404s a soft-deleted post", async () => {
    const post = await publishedPost();
    await asCreator(request(app).delete(`${BASE}/${post.id}`));

    const res = await asUser(request(app).get(`${BASE}/${post.id}`));
    expect(res.status).toBe(404);
  });

  it("counts a view", async () => {
    const post = await publishedPost();
    await asUser(request(app).get(`${BASE}/${post.id}`));
    expect((await Content.findById(post.id)).stats.viewCount).toBe(1);
  });
});

describe("POST /api/content/:id/unlock", () => {
  const paidPost = (overrides = {}) =>
    publishedPost({ visibility: "paid", priceCredits: 50, ...overrides });

  it("charges the user, pays the creator, and grants access", async () => {
    const post = await paidPost();

    const res = await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    expect(res.status).toBe(201);
    expect(res.body.entitled).toBe(true);
    expect(res.body.media[0].url).toContain("https://s3.test/view/");
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(950);
    expect((await Wallet.findOne({ userId: creator._id })).balance).toBe(50);
  });

  it("snapshots the price paid, so a later price change never alters what was bought", async () => {
    const post = await paidPost();
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));
    await Content.findByIdAndUpdate(post.id, { priceCredits: 500 });

    const unlock = await ContentUnlock.findOne({ userId: user._id, contentId: post.id });
    expect(unlock.pricePaid).toBe(50);
  });

  it("is idempotent — a second unlock charges nothing", async () => {
    const post = await paidPost();
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));
    const second = await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    expect(second.status).toBe(200);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(950);
    expect(await ContentUnlock.countDocuments({ userId: user._id })).toBe(1);
  });

  it("records the creator's earnings on the post", async () => {
    const post = await paidPost();
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    const after = await Content.findById(post.id);
    expect(after.stats.unlockCount).toBe(1);
    expect(after.stats.earnedCredits).toBe(50);
  });

  it("gives a permanent unlock no expiry", async () => {
    const post = await paidPost();
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    const unlock = await ContentUnlock.findOne({ userId: user._id });
    expect(unlock.expiresAt).toBeFalsy();
  });

  it("expires a timed unlock after the creator's chosen window", async () => {
    const post = await paidPost({ unlockMode: "timed", unlockDurationHours: 24 });
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    const unlock = await ContentUnlock.findOne({ userId: user._id });
    const hours = (unlock.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeCloseTo(24, 1);
  });

  it("withholds media again once a timed unlock has expired", async () => {
    const post = await paidPost({ unlockMode: "timed", unlockDurationHours: 24 });
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));
    await ContentUnlock.findOneAndUpdate(
      { userId: user._id },
      { expiresAt: new Date(Date.now() - 1000) }
    );

    const res = await asUser(request(app).get(`${BASE}/${post.id}`));
    expect(res.body.entitled).toBe(false);
    expect(res.body.media).toEqual([]);
  });

  it("re-purchases an expired timed unlock by updating the row, not duplicating it", async () => {
    const post = await paidPost({ unlockMode: "timed", unlockDurationHours: 24 });
    await asUser(request(app).post(`${BASE}/${post.id}/unlock`));
    await ContentUnlock.findOneAndUpdate(
      { userId: user._id },
      { expiresAt: new Date(Date.now() - 1000) }
    );

    const res = await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    expect(res.status).toBe(201);
    expect(await ContentUnlock.countDocuments({ userId: user._id, contentId: post.id })).toBe(1);
    expect((await Wallet.findOne({ userId: user._id })).balance).toBe(900);
  });

  it("402s when the wallet is short, and grants nothing", async () => {
    const post = await paidPost({ priceCredits: 5000 });
    const res = await asUser(request(app).post(`${BASE}/${post.id}/unlock`));

    expect(res.status).toBe(402);
    expect(await ContentUnlock.countDocuments()).toBe(0);
    expect((await Wallet.findOne({ userId: creator._id })).balance).toBe(0);
  });

  it("409s on content that is not for sale", async () => {
    const free = await publishedPost();
    expect((await asUser(request(app).post(`${BASE}/${free.id}/unlock`))).status).toBe(409);

    const subs = await publishedPost({ visibility: "subscribers" });
    expect((await asUser(request(app).post(`${BASE}/${subs.id}/unlock`))).status).toBe(409);
  });

  it("403s a blocked user", async () => {
    const post = await paidPost();
    await Block.create({ blockerId: user._id, blockedId: creator._id });

    const res = await asUser(request(app).post(`${BASE}/${post.id}/unlock`));
    expect(res.status).toBe(403);
  });
});

describe("PATCH and DELETE /api/content/:id", () => {
  it("edits the caption, visibility and price", async () => {
    const post = await publishedPost();

    const res = await asCreator(request(app).patch(`${BASE}/${post.id}`)).send({
      caption: "edited",
      visibility: "paid",
      priceCredits: 25,
    });

    expect(res.status).toBe(200);
    expect(res.body.caption).toBe("edited");
    expect(res.body.priceCredits).toBe(25);
  });

  it("refuses to leave paid content without a price", async () => {
    const post = await publishedPost();
    const res = await asCreator(request(app).patch(`${BASE}/${post.id}`)).send({
      visibility: "paid",
    });
    expect(res.status).toBe(400);
  });

  it("404s when another creator edits or deletes it", async () => {
    const post = await publishedPost();
    const other = await makeCreator();
    const otherToken = signToken({ id: other._id, role: "service_provider" });

    expect(
      (
        await request(app)
          .patch(`${BASE}/${post.id}`)
          .set("Authorization", `Bearer ${otherToken}`)
          .send({ caption: "mine now" })
      ).status
    ).toBe(404);

    expect(
      (
        await request(app)
          .delete(`${BASE}/${post.id}`)
          .set("Authorization", `Bearer ${otherToken}`)
      ).status
    ).toBe(404);
  });

  it("soft deletes and decrements the creator's content count", async () => {
    const keep = await publishedPost();
    const drop = await publishedPost();

    const res = await asCreator(request(app).delete(`${BASE}/${drop.id}`));

    expect(res.status).toBe(204);
    expect((await Content.findById(drop.id)).deletedAt).toBeTruthy();
    expect((await Content.findById(keep.id)).deletedAt).toBeFalsy();
    expect(
      (await ServiceProviderProfile.findOne({ userId: creator._id })).stats.contentCount
    ).toBe(1);
  });
});

describe("GET /api/content/feed", () => {
  it("returns published content from creators the user subscribes to, newest first", async () => {
    const other = await makeCreator();
    await publishedPost();
    await publishedPost();

    const otherToken = signToken({ id: other._id, role: "service_provider" });
    await createPost({}, other, otherToken);

    await subscribe();

    const res = await asUser(request(app).get(`${BASE}/feed`));

    expect(res.status).toBe(200);
    expect(res.body.content).toHaveLength(2);
    expect(res.body.content.every((c) => c.creatorId === creator._id.toString())).toBe(true);
  });

  it("pages with a cursor", async () => {
    await subscribe();
    await publishedPost();
    await publishedPost();
    await publishedPost();

    const page1 = await asUser(request(app).get(`${BASE}/feed?limit=2`));
    expect(page1.body.content).toHaveLength(2);

    const page2 = await asUser(
      request(app).get(`${BASE}/feed?limit=2&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.content).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("omits taken-down and deleted posts", async () => {
    await subscribe();
    const taken = await publishedPost();
    await takedown(taken.id);
    const deleted = await publishedPost();
    await asCreator(request(app).delete(`${BASE}/${deleted.id}`));

    const res = await asUser(request(app).get(`${BASE}/feed`));
    expect(res.body.content).toEqual([]);
  });

  it("is empty for a user with no subscriptions", async () => {
    await publishedPost();
    const res = await asUser(request(app).get(`${BASE}/feed`));
    expect(res.body.content).toEqual([]);
  });

  it("carries each item's entitlement so the app can render locks inline", async () => {
    await subscribe();
    await publishedPost({ visibility: "paid", priceCredits: 50 });

    const res = await asUser(request(app).get(`${BASE}/feed`));

    expect(res.body.content[0].entitled).toBe(false);
    expect(res.body.content[0].reason).toBe("unlock_required");
    expect(res.body.content[0].media).toEqual([]);
  });
});
