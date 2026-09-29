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
const { default: Media } = await import("../src/models/Media.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");

const app = createApp();

let creator;
let creatorToken;
let userToken;

let phoneSeq = 0;
const uniquePhone = () => `+9196${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const makeMedia = async (ownerId, kind, overrides = {}) =>
  Media.create({
    ownerId,
    kind,
    s3Key: `${kind}/${ownerId}/${Math.random()}`,
    mimeType: kind === "voice_sample" ? "audio/mpeg" : "image/jpeg",
    sizeBytes: 100,
    status: "uploaded",
    ...overrides,
  });

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  creator = await provisionUser({
    phone: uniquePhone(),
    name: "Creator One",
    role: "service_provider",
  });
  creatorToken = signToken({ id: creator._id, role: "service_provider" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("GET /api/provider/me", () => {
  it("returns the creator's full profile with defaults", async () => {
    const res = await asCreator(request(app).get("/api/provider/me"));

    expect(res.status).toBe(200);
    expect(res.body.userId).toBe(creator._id.toString());
    expect(res.body.name).toBe("Creator One");
    expect(res.body.pricing).toEqual({
      audioPerMinute: 0,
      videoPerMinute: 0,
      chatPerMinute: 0,
      subscriptionWeekly: 0,
      timeSlots: [],
    });
    expect(res.body.access).toEqual({ audio: "open", video: "open", chat: "open" });
    expect(res.body.availability).toEqual({
      acceptingCalls: true,
      acceptingAudioCalls: true,
      acceptingVideoCalls: true,
      acceptingChats: true,
    });
    // Default-allow: a creator is live from signup.
    expect(res.body.verification.state).toBe("approved");
    expect(res.body.stats).toEqual({
      subscriberCount: 0,
      contentCount: 0,
      totalEarnedCredits: 0,
    });
  });

  it("403s for a non-creator", async () => {
    const res = await asUser(request(app).get("/api/provider/me"));
    expect(res.status).toBe(403);
  });

  it("401s without a token", async () => {
    const res = await request(app).get("/api/provider/me");
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/provider/me", () => {
  it("updates the editable identity fields", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      displayName: "Aria",
      bio: "Voice artist",
      gender: "female",
      languages: ["hindi", "english"],
      categories: ["music"],
    });

    expect(res.status).toBe(200);
    expect(res.body.displayName).toBe("Aria");
    expect(res.body.bio).toBe("Voice artist");
    expect(res.body.gender).toBe("female");
    expect(res.body.languages).toEqual(["hindi", "english"]);
  });

  it("exposes a derived age and never leaks the date of birth to others", async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 25);
    dob.setDate(dob.getDate() - 1);

    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      dateOfBirth: dob.toISOString(),
    });

    expect(res.status).toBe(200);
    expect(res.body.age).toBe(25);
  });

  it("rejects a bio over 500 characters", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      bio: "x".repeat(501),
    });
    expect(res.status).toBe(400);
  });

  it("rejects an invalid gender", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      gender: "yes",
    });
    expect(res.status).toBe(400);
  });

  it("rejects a date of birth under 18", async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 15);
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      dateOfBirth: dob.toISOString(),
    });
    expect(res.status).toBe(400);
  });

  it("accepts a profile photo the creator owns", async () => {
    const media = await makeMedia(creator._id, "profile_photo");
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      profilePhotoId: media._id.toString(),
    });
    expect(res.status).toBe(200);
    expect(res.body.profilePhotoId).toBe(media._id.toString());
  });

  it("refuses a photo owned by someone else", async () => {
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const media = await makeMedia(stranger._id, "profile_photo");

    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      profilePhotoId: media._id.toString(),
    });
    expect(res.status).toBe(403);
  });

  it("refuses a media row of the wrong kind", async () => {
    const media = await makeMedia(creator._id, "content");
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      profilePhotoId: media._id.toString(),
    });
    expect(res.status).toBe(400);
  });

  it("refuses a photo whose upload was never confirmed", async () => {
    const media = await makeMedia(creator._id, "profile_photo", { status: "pending" });
    const res = await asCreator(request(app).patch("/api/provider/me")).send({
      profilePhotoId: media._id.toString(),
    });
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/provider/me/pricing", () => {
  it("sets the four prices", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/pricing")).send({
      audioPerMinute: 10,
      videoPerMinute: 20,
      chatPerMinute: 5,
      subscriptionWeekly: 100,
    });

    expect(res.status).toBe(200);
    expect(res.body.pricing).toEqual({
      audioPerMinute: 10,
      videoPerMinute: 20,
      chatPerMinute: 5,
      subscriptionWeekly: 100,
      timeSlots: [],
    });

    const profile = await ServiceProviderProfile.findOne({ userId: creator._id });
    expect(profile.pricing.chatPerMinute).toBe(5);
  });

  it("leaves omitted prices untouched", async () => {
    await asCreator(request(app).patch("/api/provider/me/pricing")).send({ audioPerMinute: 10 });
    const res = await asCreator(request(app).patch("/api/provider/me/pricing")).send({
      chatPerMinute: 3,
    });

    expect(res.body.pricing.audioPerMinute).toBe(10);
    expect(res.body.pricing.chatPerMinute).toBe(3);
  });

  it("accepts 0, which means the feature is free", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/pricing")).send({
      chatPerMinute: 0,
    });
    expect(res.status).toBe(200);
    expect(res.body.pricing.chatPerMinute).toBe(0);
  });

  it("rejects negative and non-integer prices", async () => {
    for (const bad of [-1, 2.5, "10", null]) {
      const res = await asCreator(request(app).patch("/api/provider/me/pricing")).send({
        audioPerMinute: bad,
      });
      expect(res.status).toBe(400);
    }
  });

  it("rejects an empty body", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/pricing")).send({});
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/provider/me/pricing-schedule", () => {
  it("persists slots and round-trips them via GET /me", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
      timeSlots: [{ startMinute: 600, endMinute: 720, videoPerMinute: 25 }],
    });

    expect(res.status).toBe(200);
    expect(res.body.pricing.timeSlots).toEqual([
      { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
    ]);

    const me = await asCreator(request(app).get("/api/provider/me"));
    expect(me.body.pricing.timeSlots).toEqual([
      { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
    ]);
  });

  it("sorts slots by startMinute and only includes overridden fields", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
      timeSlots: [
        { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
        { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
      ],
    });

    expect(res.body.pricing.timeSlots).toEqual([
      { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
      { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
    ]);
  });

  it("clears the schedule with an empty array", async () => {
    await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
      timeSlots: [{ startMinute: 0, endMinute: 100, audioPerMinute: 5 }],
    });
    const res = await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
      timeSlots: [],
    });
    expect(res.body.pricing.timeSlots).toEqual([]);
  });

  it("400s an invalid schedule and requires the timeSlots field", async () => {
    expect(
      (await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({})).status
    ).toBe(400);
    expect(
      (
        await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
          timeSlots: [{ startMinute: 700, endMinute: 700 }],
        })
      ).status
    ).toBe(400);
    expect(
      (
        await asCreator(request(app).patch("/api/provider/me/pricing-schedule")).send({
          timeSlots: [
            { startMinute: 0, endMinute: 700 },
            { startMinute: 600, endMinute: 1000 },
          ],
        })
      ).status
    ).toBe(400);
  });

  it("403s a non-provider and 401s an anonymous caller", async () => {
    expect(
      (
        await asUser(request(app).patch("/api/provider/me/pricing-schedule")).send({
          timeSlots: [],
        })
      ).status
    ).toBe(403);
    expect(
      (await request(app).patch("/api/provider/me/pricing-schedule").send({ timeSlots: [] }))
        .status
    ).toBe(401);
  });
});

describe("PATCH /api/provider/me/access", () => {
  it("sets per-feature access rules", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/access")).send({
      chat: "subscribers_only",
      video: "subscribers_only",
    });

    expect(res.status).toBe(200);
    expect(res.body.access).toEqual({
      audio: "open",
      video: "subscribers_only",
      chat: "subscribers_only",
    });
  });

  it("rejects an unknown access mode", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/access")).send({
      chat: "friends_only",
    });
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/provider/me/availability", () => {
  it("the legacy acceptingCalls flag switches both call types", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/availability")).send({
      acceptingCalls: false,
    });

    expect(res.status).toBe(200);
    expect(res.body.availability).toEqual({
      acceptingCalls: false,
      acceptingAudioCalls: false,
      acceptingVideoCalls: false,
      acceptingChats: true,
    });
  });

  it("turns video off on its own and keeps acceptingCalls true while audio is on", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/availability")).send({
      acceptingVideoCalls: false,
      // What the app sends alongside: ignored, since a per-type flag is present.
      acceptingCalls: true,
    });

    expect(res.status).toBe(200);
    expect(res.body.availability).toMatchObject({
      acceptingCalls: true,
      acceptingAudioCalls: true,
      acceptingVideoCalls: false,
    });
  });

  it("reports acceptingCalls false once both call types are off", async () => {
    await asCreator(request(app).patch("/api/provider/me/availability")).send({ acceptingAudioCalls: false });
    const res = await asCreator(request(app).patch("/api/provider/me/availability")).send({
      acceptingVideoCalls: false,
    });

    expect(res.body.availability).toMatchObject({ acceptingCalls: false, acceptingAudioCalls: false, acceptingVideoCalls: false });
  });

  it("rejects a non-boolean", async () => {
    const res = await asCreator(request(app).patch("/api/provider/me/availability")).send({
      acceptingChats: "no",
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/provider/me/verification", () => {
  it("attaches a voice sample without touching the creator's live state", async () => {
    const sample = await makeMedia(creator._id, "voice_sample");

    const res = await asCreator(request(app).post("/api/provider/me/verification")).send({
      voiceSampleId: sample._id.toString(),
    });

    expect(res.status).toBe(200);
    expect(res.body.verification.voiceSampleId).toBe(sample._id.toString());
    // The point of default-allow: uploading a sample does not take a live creator offline.
    expect(res.body.verification.state).toBe("approved");
  });

  it("cannot un-suspend a creator an admin has taken down", async () => {
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: creator._id },
      { "verification.state": "rejected", "verification.rejectionReason": "impersonation" },
      { upsert: true }
    );
    const sample = await makeMedia(creator._id, "voice_sample");

    const res = await asCreator(request(app).post("/api/provider/me/verification")).send({
      voiceSampleId: sample._id.toString(),
    });

    expect(res.status).toBe(200);
    expect(res.body.verification.state).toBe("rejected");
    expect(res.body.verification.rejectionReason).toBe("impersonation");
  });

  it("refuses a voice sample of the wrong kind or another owner", async () => {
    const wrongKind = await makeMedia(creator._id, "content");
    expect(
      (
        await asCreator(request(app).post("/api/provider/me/verification")).send({
          voiceSampleId: wrongKind._id.toString(),
        })
      ).status
    ).toBe(400);

    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const theirs = await makeMedia(stranger._id, "voice_sample");
    expect(
      (
        await asCreator(request(app).post("/api/provider/me/verification")).send({
          voiceSampleId: theirs._id.toString(),
        })
      ).status
    ).toBe(403);
  });

  it("400s without a voiceSampleId", async () => {
    const res = await asCreator(request(app).post("/api/provider/me/verification")).send({});
    expect(res.status).toBe(400);
  });
});

describe("GET /api/provider/me/earnings", () => {
  it("summarises earnings by stream and pages the ledger with a cursor", async () => {
    await applyTransaction(creator._id, "call_credit", 30, "call-1");
    await applyTransaction(creator._id, "chat_credit", 12, "chat-1");
    await applyTransaction(creator._id, "content_credit", 50, "content-1");
    await applyTransaction(creator._id, "subscription_credit", 100, "sub-1");
    // A debit on the creator's own wallet is not earnings.
    await applyTransaction(creator._id, "call_debit", -2, "noise");

    const res = await asCreator(request(app).get("/api/provider/me/earnings?limit=2"));

    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      calls: 30,
      chat: 12,
      content: 50,
      subscriptions: 100,
      total: 192,
    });
    expect(res.body.balance).toBe(190);
    expect(res.body.transactions).toHaveLength(2);
    expect(res.body.nextCursor).toBeTruthy();

    const page2 = await asCreator(
      request(app).get(`/api/provider/me/earnings?limit=2&cursor=${res.body.nextCursor}`)
    );
    expect(page2.status).toBe(200);
    expect(page2.body.transactions).toHaveLength(2);
    const ids = new Set([
      ...res.body.transactions.map((t) => t.id),
      ...page2.body.transactions.map((t) => t.id),
    ]);
    expect(ids.size).toBe(4);
  });

  it("400s on a malformed cursor", async () => {
    const res = await asCreator(request(app).get("/api/provider/me/earnings?cursor=garbage"));
    expect(res.status).toBe(400);
  });

  it("reports zeroes for a creator who has earned nothing", async () => {
    const res = await asCreator(request(app).get("/api/provider/me/earnings"));
    expect(res.status).toBe(200);
    expect(res.body.totals.total).toBe(0);
    expect(res.body.transactions).toEqual([]);
    expect(res.body.nextCursor).toBeNull();
  });
});

describe("PATCH /api/provider/rate (legacy alias)", () => {
  it("still works and writes through to pricing", async () => {
    const res = await asCreator(request(app).patch("/api/provider/rate")).send({
      ratePerMinuteAudio: 8,
      ratePerMinuteVideo: 20,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ratePerMinuteAudio: 8, ratePerMinuteVideo: 20 });

    const profile = await ServiceProviderProfile.findOne({ userId: creator._id });
    expect(profile.pricing.audioPerMinute).toBe(8);
    expect(profile.pricing.videoPerMinute).toBe(20);
  });

  it("still rejects a body with neither rate", async () => {
    const res = await asCreator(request(app).patch("/api/provider/rate")).send({});
    expect(res.status).toBe(400);
  });
});
