import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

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
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { default: Content } = await import("../src/models/Content.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Block } = await import("../src/models/Block.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { markOnline, clearAll: clearPresence } = await import("../src/realtime/presence.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { registerCall, removeCall, clearAll: clearCalls } = await import("../src/realtime/callRegistry.js");
const { applyTransaction } = await import("../src/services/walletService.js");

const app = createApp();
const BASE = "/api/creators";

let phoneSeq = 0;
const uniquePhone = () => `+9191${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;

// Online by default: discovery lists nobody else, so a creator a test means to find must be.
const makeCreator = async (profile = {}, { online = true } = {}) => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      "verification.state": "approved",
      displayName: "Aria",
      "pricing.audioPerMinute": 10,
      "pricing.videoPerMinute": 20,
      "pricing.chatPerMinute": 5,
      "pricing.subscriptionWeekly": 100,
      ...profile,
    },
    { upsert: true }
  );
  if (online) markOnline(account._id.toString(), `socket-${account._id}`);
  return account;
};

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
  await applyTransaction(user._id, "seed", 1000, "test");
});

afterEach(async () => {
  clearPresence();
  clearCalls();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("GET /api/creators", () => {
  it("lists approved creators with their pricing and online state", async () => {
    const creator = await makeCreator();

    const res = await asUser(request(app).get(BASE));

    expect(res.status).toBe(200);
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0]).toMatchObject({
      id: creator._id.toString(),
      displayName: "Aria",
      online: true,
    });
    expect(res.body.creators[0].pricing.audioPerMinute).toBe(10);
  });

  it("marks a creator who is on another call as busy, until the call ends", async () => {
    const creator = await makeCreator();
    const other = await provisionUser({ phone: uniquePhone(), name: "Other", role: "user" });

    let res = await asUser(request(app).get(BASE));
    expect(res.body.creators[0].busy).toBe(false);

    registerCall("call-1", { callerId: other._id, providerId: creator._id, callerName: "Other", callType: "audio" });
    res = await asUser(request(app).get(BASE));
    expect(res.body.creators[0]).toMatchObject({ id: creator._id.toString(), online: true, busy: true });
    res = await asUser(request(app).get(`${BASE}/${creator._id}`));
    expect(res.body.busy ?? res.body.creator?.busy).toBe(true);

    removeCall("call-1");
    res = await asUser(request(app).get(BASE));
    expect(res.body.creators[0].busy).toBe(false);
  });

  it("lists busy creators after every free one, across pages", async () => {
    const other = await provisionUser({ phone: uniquePhone(), name: "Other", role: "user" });
    const busyCreator = await makeCreator({ "stats.subscriberCount": 100 });
    const free1 = await makeCreator({ "stats.subscriberCount": 5 });
    const free2 = await makeCreator({ "stats.subscriberCount": 1 });
    registerCall("call-b", { callerId: other._id, providerId: busyCreator._id, callerName: "Other", callType: "audio" });

    let res = await asUser(request(app).get(BASE));
    expect(res.body.creators.map((c) => c.id)).toEqual([
      free1._id.toString(),
      free2._id.toString(),
      busyCreator._id.toString(),
    ]);

    const seen = [];
    let cursor;
    for (let i = 0; i < 5; i += 1) {
      const url = cursor ? `${BASE}?limit=2&cursor=${encodeURIComponent(cursor)}` : `${BASE}?limit=2`;
      res = await asUser(request(app).get(url));
      expect(res.status).toBe(200);
      seen.push(...res.body.creators.map((c) => c.id));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }
    expect(seen).toEqual([free1._id.toString(), free2._id.toString(), busyCreator._id.toString()]);

    // A page that ends exactly on the last free creator still leads on to the busy ones.
    res = await asUser(request(app).get(`${BASE}?limit=1`));
    res = await asUser(request(app).get(`${BASE}?limit=1&cursor=${encodeURIComponent(res.body.nextCursor)}`));
    expect(res.body.creators.map((c) => c.id)).toEqual([free2._id.toString()]);
    expect(res.body.nextCursor).toBeTruthy();
    res = await asUser(request(app).get(`${BASE}?limit=1&cursor=${encodeURIComponent(res.body.nextCursor)}`));
    expect(res.body.creators.map((c) => c.id)).toEqual([busyCreator._id.toString()]);
    expect(res.body.nextCursor).toBeNull();

    removeCall("call-b");
  });

  it.each(["unverified", "pending", "rejected"])("hides a creator in state %s", async (state) => {
    await makeCreator({ "verification.state": state });
    const res = await asUser(request(app).get(BASE));
    expect(res.body.creators).toEqual([]);
  });

  it("hides creators the caller has blocked, in either direction", async () => {
    const blockedByUser = await makeCreator();
    const blockingUser = await makeCreator();
    await makeCreator();

    await Block.create({ blockerId: user._id, blockedId: blockedByUser._id });
    await Block.create({ blockerId: blockingUser._id, blockedId: user._id });

    const res = await asUser(request(app).get(BASE));
    expect(res.body.creators).toHaveLength(1);
  });

  it.each([undefined, "popular", "new", "price", "online"])(
    "never lists an offline creator (sort %s)",
    async (sort) => {
      const online = await makeCreator();
      await makeCreator({}, { online: false });

      const res = await asUser(request(app).get(sort ? `${BASE}?sort=${sort}` : BASE));
      expect(res.body.creators.map((c) => c.id)).toEqual([online._id.toString()]);
    }
  );

  it("hides an online creator with audio, video and chat all switched off", async () => {
    await makeCreator({
      "availability.acceptingAudioCalls": false,
      "availability.acceptingVideoCalls": false,
      "availability.acceptingCalls": false,
      "availability.acceptingChats": false,
    });

    const res = await asUser(request(app).get(BASE));
    expect(res.body.creators).toEqual([]);
  });

  it.each([
    ["audio", { "availability.acceptingAudioCalls": true }],
    ["video", { "availability.acceptingVideoCalls": true }],
    ["chat", { "availability.acceptingChats": true }],
  ])("lists an online creator with only %s switched on", async (_name, on) => {
    await makeCreator({
      "availability.acceptingAudioCalls": false,
      "availability.acceptingVideoCalls": false,
      "availability.acceptingCalls": false,
      "availability.acceptingChats": false,
      ...on,
    });

    const res = await asUser(request(app).get(BASE));
    expect(res.body.creators).toHaveLength(1);
  });

  it("reads a pre-split profile's legacy acceptingCalls flag", async () => {
    const creator = await makeCreator({ "availability.acceptingChats": false });
    await ServiceProviderProfile.updateOne(
      { userId: creator._id },
      {
        $unset: { "availability.acceptingAudioCalls": 1, "availability.acceptingVideoCalls": 1 },
        $set: { "availability.acceptingCalls": true },
      }
    );

    const res = await asUser(request(app).get(BASE));
    expect(res.body.creators).toHaveLength(1);
  });

  it("filters by language and category", async () => {
    await makeCreator({ languages: ["hindi"], categories: ["music"] });
    await makeCreator({ languages: ["tamil"], categories: ["comedy"] });

    expect((await asUser(request(app).get(`${BASE}?language=hindi`))).body.creators).toHaveLength(
      1
    );
    expect((await asUser(request(app).get(`${BASE}?category=comedy`))).body.creators).toHaveLength(
      1
    );
    expect(
      (await asUser(request(app).get(`${BASE}?language=hindi&category=comedy`))).body.creators
    ).toHaveLength(0);
  });

  it("filters by a maximum audio rate", async () => {
    await makeCreator({ "pricing.audioPerMinute": 5 });
    await makeCreator({ "pricing.audioPerMinute": 50 });

    const res = await asUser(request(app).get(`${BASE}?maxAudioRate=10`));
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].pricing.audioPerMinute).toBe(5);
  });

  it("filters to creators who have published something", async () => {
    await makeCreator({ "stats.contentCount": 3 });
    await makeCreator();

    const res = await asUser(request(app).get(`${BASE}?hasContent=true`));
    expect(res.body.creators).toHaveLength(1);
  });

  it("sorts by popularity, cheapest price, and newest", async () => {
    const popular = await makeCreator({
      "stats.subscriberCount": 100,
      "pricing.audioPerMinute": 90,
    });
    const cheap = await makeCreator({
      "stats.subscriberCount": 1,
      "pricing.audioPerMinute": 1,
    });

    const byPopular = await asUser(request(app).get(`${BASE}?sort=popular`));
    expect(byPopular.body.creators[0].id).toBe(popular._id.toString());

    const byPrice = await asUser(request(app).get(`${BASE}?sort=price`));
    expect(byPrice.body.creators[0].id).toBe(cheap._id.toString());

    const byNew = await asUser(request(app).get(`${BASE}?sort=new`));
    expect(byNew.body.creators[0].id).toBe(cheap._id.toString());
  });

  it("pages with a cursor and never repeats a creator", async () => {
    for (let i = 0; i < 3; i += 1) await makeCreator({ "stats.subscriberCount": i });
    // Page two's keyset filter must not displace the online and switched-on rules.
    await makeCreator({ "stats.subscriberCount": -1 }, { online: false });
    await makeCreator({
      "stats.subscriberCount": -2,
      "availability.acceptingAudioCalls": false,
      "availability.acceptingVideoCalls": false,
      "availability.acceptingCalls": false,
      "availability.acceptingChats": false,
    });

    const page1 = await asUser(request(app).get(`${BASE}?limit=2&sort=popular`));
    expect(page1.body.creators).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await asUser(
      request(app).get(`${BASE}?limit=2&sort=popular&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.creators).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();

    const ids = new Set([
      ...page1.body.creators.map((c) => c.id),
      ...page2.body.creators.map((c) => c.id),
    ]);
    expect(ids.size).toBe(3);
  });

  it("400s on an unknown sort and a malformed cursor", async () => {
    expect((await asUser(request(app).get(`${BASE}?sort=vibes`))).status).toBe(400);
    expect((await asUser(request(app).get(`${BASE}?cursor=garbage`))).status).toBe(400);
  });

  it("401s without a token", async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
  });
});

describe("GET /api/creators/:id", () => {
  it("returns the public profile with a per-feature access verdict for the caller", async () => {
    const creator = await makeCreator({ "access.chat": "subscribers_only" });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}`));

    expect(res.status).toBe(200);
    expect(res.body.displayName).toBe("Aria");
    expect(res.body.access.audio).toMatchObject({ allowed: true, rate: 10 });
    expect(res.body.access.chat).toMatchObject({
      allowed: false,
      reason: "subscription_required",
      requires: "subscription",
    });
  });

  it("exposes a derived age but never the date of birth", async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 27);
    dob.setDate(dob.getDate() - 1);
    const creator = await makeCreator({ dateOfBirth: dob });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}`));

    expect(res.body.age).toBe(27);
    expect(res.body.dateOfBirth).toBeUndefined();
  });

  it("serves an approved profile photo but not an unapproved one", async () => {
    const creator = await makeCreator();
    const photo = await Media.create({
      ownerId: creator._id,
      kind: "profile_photo",
      s3Key: `profile/${creator._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "pending",
    });
    await ServiceProviderProfile.updateOne(
      { userId: creator._id },
      { profilePhotoId: photo._id }
    );

    const hidden = await asUser(request(app).get(`${BASE}/${creator._id}`));
    expect(hidden.body.profilePhotoUrl).toBeNull();

    await Media.findByIdAndUpdate(photo._id, { moderationState: "approved" });
    const shown = await asUser(request(app).get(`${BASE}/${creator._id}`));
    expect(shown.body.profilePhotoUrl).toContain("https://s3.test/view/");
  });

  it("includes a few content previews with their entitlement", async () => {
    const creator = await makeCreator();
    const media = await Media.create({
      ownerId: creator._id,
      kind: "content",
      s3Key: `content/${creator._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
    });
    await Content.create({
      creatorId: creator._id,
      mediaIds: [media._id],
      visibility: "subscribers",
      moderationState: "approved",
      publishedAt: new Date(),
    });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}`));

    expect(res.body.content).toHaveLength(1);
    expect(res.body.content[0].entitled).toBe(false);
    expect(res.body.content[0].media).toEqual([]);
  });

  it("404s an unapproved creator and 403s a blocked one", async () => {
    const pending = await makeCreator({ "verification.state": "pending" });
    expect((await asUser(request(app).get(`${BASE}/${pending._id}`))).status).toBe(404);

    const blocked = await makeCreator();
    await Block.create({ blockerId: blocked._id, blockedId: user._id });
    expect((await asUser(request(app).get(`${BASE}/${blocked._id}`))).status).toBe(403);
  });

  it("400s a malformed id and 404s an unknown one", async () => {
    expect((await asUser(request(app).get(`${BASE}/nope`))).status).toBe(400);
    expect(
      (await asUser(request(app).get(`${BASE}/64b7f9f9f9f9f9f9f9f9f9f9`))).status
    ).toBe(404);
  });
});

describe("GET /api/creators/:id/content", () => {
  const publishFor = async (creatorId, overrides = {}) => {
    const media = await Media.create({
      ownerId: creatorId,
      kind: "content",
      s3Key: `content/${creatorId}/${Math.random()}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
    });
    return Content.create({
      creatorId,
      mediaIds: [media._id],
      moderationState: "approved",
      publishedAt: new Date(),
      ...overrides,
    });
  };

  it("lists published content with the caller's entitlement per item", async () => {
    const creator = await makeCreator();
    await publishFor(creator._id, { visibility: "public" });
    await publishFor(creator._id, { visibility: "subscribers" });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}/content`));

    expect(res.status).toBe(200);
    expect(res.body.content).toHaveLength(2);
    const bySubscriberOnly = res.body.content.find((c) => c.visibility === "subscribers");
    expect(bySubscriberOnly.entitled).toBe(false);
    expect(bySubscriberOnly.media).toEqual([]);
  });

  it("unlocks subscriber content once the caller subscribes", async () => {
    const creator = await makeCreator();
    await publishFor(creator._id, { visibility: "subscribers" });
    await Subscription.create({
      userId: user._id,
      creatorId: creator._id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}/content`));
    expect(res.body.content[0].entitled).toBe(true);
    expect(res.body.content[0].media).toHaveLength(1);
  });

  it("omits unpublished posts and pages with a cursor", async () => {
    const creator = await makeCreator();
    await publishFor(creator._id);
    await publishFor(creator._id);
    await publishFor(creator._id, { moderationState: "pending", publishedAt: null });

    const page1 = await asUser(request(app).get(`${BASE}/${creator._id}/content?limit=1`));
    expect(page1.body.content).toHaveLength(1);

    const page2 = await asUser(
      request(app).get(`${BASE}/${creator._id}/content?limit=1&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.content).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("403s a blocked caller", async () => {
    const creator = await makeCreator();
    await Block.create({ blockerId: user._id, blockedId: creator._id });

    const res = await asUser(request(app).get(`${BASE}/${creator._id}/content`));
    expect(res.status).toBe(403);
  });
});
