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
const { default: ChatThread } = await import("../src/models/ChatThread.js");
const { default: ChatMessage } = await import("../src/models/ChatMessage.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Block } = await import("../src/models/Block.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { default: User } = await import("../src/models/User.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/chat";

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
    { "verification.state": "approved", displayName: "Aria", "pricing.chatPerMinute": 5, ...profile },
    { upsert: true }
  );
  return account;
};

beforeAll(async () => {
  await connectTestDb();
  await ChatThread.syncIndexes();
  await ChatMessage.syncIndexes();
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

const openThread = (creatorId = creator._id) =>
  asUser(request(app).post(`${BASE}/threads`)).send({ creatorId: creatorId.toString() });

const say = (threadId, senderId, body, extra = {}) =>
  ChatMessage.create({ threadId, senderId, type: "text", body, ...extra });

describe("POST /api/chat/threads", () => {
  it("opens a thread with a creator", async () => {
    const res = await openThread();

    expect(res.status).toBe(200);
    expect(res.body.peer).toMatchObject({ id: creator._id.toString(), displayName: "Aria" });
    expect(res.body.unreadCount).toBe(0);
  });

  it("is idempotent — one thread per pair", async () => {
    const first = await openThread();
    const second = await openThread();

    expect(second.body.id).toBe(first.body.id);
    expect(await ChatThread.countDocuments()).toBe(1);
  });

  it("opens even when the wallet is empty — reading history must not need credits", async () => {
    const expensive = await makeCreator({ "pricing.chatPerMinute": 9999 });
    const res = await openThread(expensive._id);
    expect(res.status).toBe(200);
  });

  it("still opens when the creator has stopped accepting chats", async () => {
    // Availability gates STARTING a session, not reading the conversation you already have.
    await ServiceProviderProfile.updateOne(
      { userId: creator._id },
      { "availability.acceptingChats": false }
    );
    expect((await openThread()).status).toBe(200);
  });

  it("403s a blocked pair and 404s an unapproved creator", async () => {
    await Block.create({ blockerId: creator._id, blockedId: user._id });
    expect((await openThread()).status).toBe(403);

    const pending = await makeCreator({ "verification.state": "pending" });
    expect((await openThread(pending._id)).status).toBe(404);
  });

  it("403s a creator trying to open a thread", async () => {
    const res = await asCreator(request(app).post(`${BASE}/threads`)).send({
      creatorId: creator._id.toString(),
    });
    expect(res.status).toBe(403);
  });

  it("400s without a creatorId", async () => {
    expect((await asUser(request(app).post(`${BASE}/threads`)).send({})).status).toBe(400);
  });
});

describe("GET /api/chat/threads", () => {
  it("shows the inbox to both sides, each seeing the other as the peer", async () => {
    const thread = (await openThread()).body;
    await say(thread.id, creator._id, "hi there");
    await ChatThread.updateOne(
      { _id: thread.id },
      { lastMessagePreview: "hi there", unreadForUser: 1 }
    );

    const inbox = await asUser(request(app).get(`${BASE}/threads`));
    expect(inbox.body.threads[0].peer.id).toBe(creator._id.toString());
    expect(inbox.body.threads[0].unreadCount).toBe(1);
    expect(inbox.body.threads[0].lastMessagePreview).toBe("hi there");

    const creatorInbox = await asCreator(request(app).get(`${BASE}/threads`));
    expect(creatorInbox.body.threads[0].peer.id).toBe(user._id.toString());
    expect(creatorInbox.body.threads[0].unreadCount).toBe(0);
  });

  it("orders by most recent activity and pages with a cursor", async () => {
    const a = await makeCreator();
    const b = await makeCreator();
    const first = (await openThread(a._id)).body;
    const second = (await openThread(b._id)).body;
    await ChatThread.updateOne({ _id: first.id }, { lastMessageAt: new Date(Date.now() + 5000) });

    const page1 = await asUser(request(app).get(`${BASE}/threads?limit=1`));
    expect(page1.body.threads[0].id).toBe(first.id);

    const page2 = await asUser(
      request(app).get(`${BASE}/threads?limit=1&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.threads[0].id).toBe(second.id);
  });

  it("falls back to the account-level photo for a peer with no ServiceProviderProfile", async () => {
    const media = await Media.create({
      ownerId: user._id,
      kind: "profile_photo",
      s3Key: `profile/${user._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "not_required",
    });
    await User.findByIdAndUpdate(user._id, { profilePhotoId: media._id });
    await openThread();

    const creatorInbox = await asCreator(request(app).get(`${BASE}/threads`));
    expect(creatorInbox.body.threads[0].peer.profilePhotoId).toBe(media._id.toString());
  });

  it("never shows a thread the caller is not in", async () => {
    await openThread();
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app)
      .get(`${BASE}/threads`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(res.body.threads).toEqual([]);
  });
});

describe("GET /api/chat/threads/:id/messages", () => {
  it("returns history newest first with a cursor", async () => {
    const thread = (await openThread()).body;
    await say(thread.id, user._id, "one");
    await say(thread.id, creator._id, "two");
    await say(thread.id, user._id, "three");

    const page1 = await asUser(request(app).get(`${BASE}/threads/${thread.id}/messages?limit=2`));
    expect(page1.status).toBe(200);
    expect(page1.body.messages).toHaveLength(2);
    expect(page1.body.messages[0].body).toBe("three");

    const page2 = await asUser(
      request(app).get(`${BASE}/threads/${thread.id}/messages?limit=2&cursor=${page1.body.nextCursor}`)
    );
    expect(page2.body.messages).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("resolves a view URL for a chat attachment", async () => {
    const thread = (await openThread()).body;
    const media = await Media.create({
      ownerId: user._id,
      kind: "chat_attachment",
      s3Key: `chat/${user._id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "not_required",
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    await ChatMessage.create({
      threadId: thread.id,
      senderId: user._id,
      type: "image",
      mediaId: media._id,
    });

    const res = await asCreator(request(app).get(`${BASE}/threads/${thread.id}/messages`));
    expect(res.body.messages[0].media.url).toContain("https://s3.test/view/");
    expect(res.body.messages[0].mediaExpired).toBe(false);
  });

  it("keeps an expired attachment in the transcript but serves no URL for it", async () => {
    const thread = (await openThread()).body;
    const media = await Media.create({
      ownerId: user._id,
      kind: "chat_attachment",
      s3Key: `chat/${user._id}/b.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "not_required",
      expiresAt: new Date(Date.now() - 1000),
    });
    await ChatMessage.create({
      threadId: thread.id,
      senderId: user._id,
      type: "image",
      mediaId: media._id,
    });

    const res = await asCreator(request(app).get(`${BASE}/threads/${thread.id}/messages`));
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.messages[0].media).toBeNull();
    expect(res.body.messages[0].mediaExpired).toBe(true);
  });

  it("404s a thread the caller is not part of", async () => {
    const thread = (await openThread()).body;
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });
    const strangerToken = signToken({ id: stranger._id, role: "user" });

    const res = await request(app)
      .get(`${BASE}/threads/${thread.id}/messages`)
      .set("Authorization", `Bearer ${strangerToken}`);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/chat/threads/:id/read", () => {
  it("marks the other side's messages read and clears the counter", async () => {
    const thread = (await openThread()).body;
    await say(thread.id, creator._id, "one");
    await say(thread.id, creator._id, "two");
    await ChatThread.updateOne({ _id: thread.id }, { unreadForUser: 2 });

    const res = await asUser(request(app).post(`${BASE}/threads/${thread.id}/read`)).send({});

    expect(res.status).toBe(200);
    expect(res.body.unreadCount).toBe(0);
    expect(await ChatMessage.countDocuments({ readAt: null, senderId: creator._id })).toBe(0);
  });

  it("marks only up to the message the client actually saw", async () => {
    const thread = (await openThread()).body;
    const seen = await say(thread.id, creator._id, "seen");
    await say(thread.id, creator._id, "arrived after");
    await ChatThread.updateOne({ _id: thread.id }, { unreadForUser: 2 });

    const res = await asUser(request(app).post(`${BASE}/threads/${thread.id}/read`)).send({
      upToMessageId: seen._id.toString(),
    });

    expect(res.body.unreadCount).toBe(1);
  });

  it("never marks the caller's own messages read", async () => {
    const thread = (await openThread()).body;
    await say(thread.id, user._id, "mine");

    await asUser(request(app).post(`${BASE}/threads/${thread.id}/read`)).send({});

    const own = await ChatMessage.findOne({ senderId: user._id });
    expect(own.readAt).toBeFalsy();
  });
});

describe("GET /api/chat/sessions/:id", () => {
  it("returns a billed session to either participant", async () => {
    const thread = (await openThread()).body;
    const session = await ChatSession.create({
      threadId: thread.id,
      userId: user._id,
      creatorId: creator._id,
      ratePerMinuteSnapshot: 5,
      minutesBilled: 3,
      status: "ended",
      endedAt: new Date(),
      endReason: "ended_by_participant",
    });

    const forUser = await asUser(request(app).get(`${BASE}/sessions/${session._id}`));
    expect(forUser.status).toBe(200);
    expect(forUser.body).toMatchObject({
      minutesBilled: 3,
      ratePerMinute: 5,
      endReason: "ended_by_participant",
    });

    const forCreator = await asCreator(request(app).get(`${BASE}/sessions/${session._id}`));
    expect(forCreator.status).toBe(200);
  });

  it("404s for anyone else", async () => {
    const thread = (await openThread()).body;
    const session = await ChatSession.create({
      threadId: thread.id,
      userId: user._id,
      creatorId: creator._id,
      ratePerMinuteSnapshot: 5,
    });
    const stranger = await provisionUser({ phone: uniquePhone(), name: "S", role: "user" });

    const res = await request(app)
      .get(`${BASE}/sessions/${session._id}`)
      .set("Authorization", `Bearer ${signToken({ id: stranger._id, role: "user" })}`);
    expect(res.status).toBe(404);
  });
});
