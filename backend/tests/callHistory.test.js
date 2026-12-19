import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { createApp } from "../src/app.js";
import Call from "../src/models/Call.js";
import Media from "../src/models/Media.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import User from "../src/models/User.js";
import { provisionUser, signToken } from "../src/services/authService.js";

const app = createApp();
const BASE = "/api/calls";

let phoneSeq = 0;
const uniquePhone = () => `+9189${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;
let creator;
let creatorToken;

const makeCreator = async (profile = {}) => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    { "verification.state": "approved", displayName: "Aria", ...profile },
    { upsert: true }
  );
  return account;
};

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
  creator = await makeCreator();
  creatorToken = signToken({ id: creator._id, role: "service_provider" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);

const makeCall = (overrides = {}) =>
  Call.create({
    callerId: user._id,
    providerId: creator._id,
    callType: "audio",
    status: "ended",
    ratePerMinuteSnapshot: 5,
    minutesBilled: 3,
    endReason: "ended_by_participant",
    startedAt: new Date(),
    endedAt: new Date(),
    ...overrides,
  });

describe("GET /api/calls", () => {
  it("shows the call to both sides, each seeing the other as the peer", async () => {
    await makeCall();

    const forUser = await asUser(request(app).get(BASE));
    expect(forUser.status).toBe(200);
    expect(forUser.body.calls).toHaveLength(1);
    expect(forUser.body.calls[0]).toMatchObject({
      role: "caller",
      callType: "audio",
      status: "ended",
      ratePerMinute: 5,
      minutesBilled: 3,
      creditsSpent: 15,
      endReason: "ended_by_participant",
    });
    expect(forUser.body.calls[0].peer).toMatchObject({
      id: creator._id.toString(),
      displayName: "Aria",
    });

    const forCreator = await asCreator(request(app).get(BASE));
    expect(forCreator.status).toBe(200);
    expect(forCreator.body.calls[0].role).toBe("provider");
    expect(forCreator.body.calls[0].peer.id).toBe(user._id.toString());
  });

  it("falls back to the account-level photo for a peer with no ServiceProviderProfile", async () => {
    const media = await Media.create({
      ownerId: user._id,
      kind: "profile_photo",
      s3Key: `profile/${user._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
    });
    await User.findByIdAndUpdate(user._id, { profilePhotoId: media._id });
    await makeCall();

    const res = await asCreator(request(app).get(BASE));
    expect(res.body.calls[0].peer.profilePhotoId).toBe(media._id.toString());
  });

  it("derives creditsSpent from minutesBilled x ratePerMinute rather than storing it", async () => {
    await makeCall({ ratePerMinuteSnapshot: 7, minutesBilled: 4 });
    const res = await asUser(request(app).get(BASE));
    expect(res.body.calls[0].creditsSpent).toBe(28);
  });

  it("orders newest first and pages with a cursor", async () => {
    const older = await makeCall();
    await new Promise((r) => setTimeout(r, 5));
    const newer = await makeCall();

    const page1 = await asUser(request(app).get(`${BASE}?limit=1`));
    expect(page1.body.calls[0].id).toBe(newer._id.toString());
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await asUser(request(app).get(`${BASE}?limit=1&cursor=${page1.body.nextCursor}`));
    expect(page2.body.calls[0].id).toBe(older._id.toString());
    expect(page2.body.nextCursor).toBeNull();
  });

  it("never shows a call the caller was not part of", async () => {
    await makeCall();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app).get(BASE).set("Authorization", `Bearer ${strangerToken}`);
    expect(res.body.calls).toEqual([]);
  });

  it("400s a malformed cursor or out-of-range limit", async () => {
    expect((await asUser(request(app).get(`${BASE}?cursor=not-valid`))).status).toBe(400);
    expect((await asUser(request(app).get(`${BASE}?limit=0`))).status).toBe(400);
  });

  it("401s without a token", async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
  });
});

describe("GET /api/calls/:id", () => {
  it("returns a call to either participant", async () => {
    const call = await makeCall();

    const forUser = await asUser(request(app).get(`${BASE}/${call._id}`));
    expect(forUser.status).toBe(200);
    expect(forUser.body).toMatchObject({ minutesBilled: 3, ratePerMinute: 5, creditsSpent: 15 });

    const forCreator = await asCreator(request(app).get(`${BASE}/${call._id}`));
    expect(forCreator.status).toBe(200);
  });

  it("404s for anyone who wasn't a participant", async () => {
    const call = await makeCall();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });

    const res = await request(app)
      .get(`${BASE}/${call._id}`)
      .set("Authorization", `Bearer ${signToken({ id: stranger._id, role: "user" })}`);
    expect(res.status).toBe(404);
  });

  it("400s a malformed id", async () => {
    expect((await asUser(request(app).get(`${BASE}/not-an-id`))).status).toBe(400);
  });
});
