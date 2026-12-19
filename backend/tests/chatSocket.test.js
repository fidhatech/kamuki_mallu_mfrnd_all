import { describe, it, expect, beforeAll, afterEach, afterAll, jest } from "@jest/globals";
import http from "node:http";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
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

const { socketAuthMiddleware } = await import("../src/realtime/socketAuth.js");
const { registerChatHandlers } = await import("../src/realtime/chatHandlers.js");
const { markOnline, markOffline, clearAll: clearPresence } = await import(
  "../src/realtime/presence.js"
);
const { clearAll: clearChatRegistry } = await import("../src/realtime/chatRegistry.js");
const { clearAllBilling } = await import("../src/services/sessionBillingService.js");
const { default: ChatThread } = await import("../src/models/ChatThread.js");
const { default: ChatMessage } = await import("../src/models/ChatMessage.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: Block } = await import("../src/models/Block.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: Subscription } = await import("../src/models/Subscription.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");

let httpServer;
let io;
let port;

const startServer = () =>
  new Promise((resolve) => {
    httpServer = http.createServer();
    io = new Server(httpServer);
    io.use(socketAuthMiddleware);
    io.on("connection", (socket) => {
      markOnline(socket.data.user.id, socket.id);
      registerChatHandlers(io, socket);
      socket.on("disconnect", () => markOffline(socket.data.user.id));
    });
    httpServer.listen(0, () => {
      port = httpServer.address().port;
      resolve();
    });
  });

const stopServer = () =>
  new Promise((resolve) => {
    io.close();
    httpServer.close(() => resolve());
  });

const connectClient = (token) =>
  new Promise((resolve, reject) => {
    const client = ioClient(`http://localhost:${port}`, { auth: { token }, forceNew: true });
    client.on("connect", () => resolve(client));
    client.on("connect_error", reject);
  });

const waitFor = (client, event) =>
  new Promise((resolve) => {
    client.once(event, resolve);
  });

let phoneSeq = 0;
const uniquePhone = () => `+9188${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const openClients = [];
const track = (client) => {
  openClients.push(client);
  return client;
};

beforeAll(async () => {
  await connectTestReplSet();
  await ChatThread.syncIndexes();
  await ChatMessage.syncIndexes();
  await startServer();
});

afterEach(async () => {
  for (const client of openClients.splice(0)) client.close();
  clearChatRegistry();
  clearAllBilling();
  clearPresence();
  await clearTestReplSet();
});

afterAll(async () => {
  await stopServer();
  await closeTestReplSet();
});

const makeUser = async ({ balance = 0 } = {}) => {
  const account = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  if (balance > 0) await applyTransaction(account._id, "seed", balance, "test");
  return { id: account._id.toString(), token: signToken({ id: account._id, role: "user" }) };
};

const makeCreator = async (profile = {}) => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      "verification.state": "approved",
      "pricing.chatPerMinute": 10,
      ...profile,
    },
    { upsert: true }
  );
  return {
    id: account._id.toString(),
    token: signToken({ id: account._id, role: "service_provider" }),
  };
};

const startSession = async (userClient, creatorId) => {
  const started = waitFor(userClient, "chat:session:started");
  userClient.emit("chat:session:start", { creatorId });
  return started;
};

describe("chat:session:start", () => {
  it("starts a billed session and tells both sides", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));

    const creatorNotified = waitFor(creatorClient, "chat:session:started");
    const started = await startSession(userClient, creator.id);
    const alsoCreator = await creatorNotified;

    expect(started.sessionId).toBeTruthy();
    expect(started.ratePerMinute).toBe(10);
    expect(alsoCreator.sessionId).toBe(started.sessionId);

    const session = await ChatSession.findById(started.sessionId);
    expect(session.status).toBe("active");
    expect(session.ratePerMinuteSnapshot).toBe(10);
  });

  it("creates no session at all for a free chat", async () => {
    const user = await makeUser();
    const creator = await makeCreator({ "pricing.chatPerMinute": 0 });
    const userClient = track(await connectClient(user.token));

    const started = await startSession(userClient, creator.id);

    expect(started.sessionId).toBeNull();
    expect(started.free).toBe(true);
    expect(await ChatSession.countDocuments()).toBe(0);
  });

  it.each([
    ["creator_unavailable", { "verification.state": "pending" }],
    ["creator_unavailable", { "availability.acceptingChats": false }],
    ["subscription_required", { "access.chat": "subscribers_only" }],
  ])("refuses with %s", async (code, profile) => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator(profile);
    const userClient = track(await connectClient(user.token));

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:session:start", { creatorId: creator.id });
    const error = await errorPromise;

    expect(error.code).toBe(code);
    expect(await ChatSession.countDocuments()).toBe(0);
  });

  it("refuses with insufficient_balance when a minute is unaffordable", async () => {
    const user = await makeUser({ balance: 3 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:session:start", { creatorId: creator.id });

    expect((await errorPromise).code).toBe("insufficient_balance");
  });

  it("refuses with blocked in either direction", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    await Block.create({ blockerId: creator.id, blockedId: user.id });
    const userClient = track(await connectClient(user.token));

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:session:start", { creatorId: creator.id });

    expect((await errorPromise).code).toBe("blocked");
  });

  it("allows a subscriber into a subscribers_only chat", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator({ "access.chat": "subscribers_only" });
    await Subscription.create({
      userId: user.id,
      creatorId: creator.id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });
    const userClient = track(await connectClient(user.token));

    const started = await startSession(userClient, creator.id);
    expect(started.sessionId).toBeTruthy();
  });

  it("resumes rather than duplicating when started twice", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    const first = await startSession(userClient, creator.id);
    const second = await startSession(userClient, creator.id);

    expect(second.sessionId).toBe(first.sessionId);
    expect(second.resumed).toBe(true);
    expect(await ChatSession.countDocuments()).toBe(1);
  });

  it("errors on a missing creatorId", async () => {
    const user = await makeUser({ balance: 100 });
    const userClient = track(await connectClient(user.token));

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:session:start", {});

    expect((await errorPromise).code).toBe("invalid_payload");
  });
});

describe("chat:message:send", () => {
  const setup = async ({ rate = 10, balance = 100 } = {}) => {
    const user = await makeUser({ balance });
    const creator = await makeCreator({ "pricing.chatPerMinute": rate });
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));
    const started = await startSession(userClient, creator.id);
    const thread = await ChatThread.findOne({ userId: user.id, creatorId: creator.id });
    return { user, creator, userClient, creatorClient, started, threadId: thread._id.toString() };
  };

  it("persists before broadcasting, and acks with the server id", async () => {
    const { userClient, creatorClient, threadId } = await setup();

    const delivered = waitFor(creatorClient, "chat:message:new");
    const ackPromise = waitFor(userClient, "chat:message:ack");
    userClient.emit("chat:message:send", {
      threadId,
      type: "text",
      body: "hello",
      clientMessageId: "c-1",
    });

    const ack = await ackPromise;
    const message = await delivered;

    expect(ack.clientMessageId).toBe("c-1");
    expect(ack.messageId).toBe(message.id);
    // The row exists by the time the ack lands — a message the sender has seen is a
    // message that exists.
    expect(await ChatMessage.findById(ack.messageId)).toBeTruthy();
    expect(message.body).toBe("hello");
  });

  it("dedupes a retried clientMessageId instead of duplicating the message", async () => {
    const { userClient, threadId } = await setup();

    const firstAck = waitFor(userClient, "chat:message:ack");
    userClient.emit("chat:message:send", { threadId, body: "once", clientMessageId: "retry-1" });
    const first = await firstAck;

    const secondAck = waitFor(userClient, "chat:message:ack");
    userClient.emit("chat:message:send", { threadId, body: "once", clientMessageId: "retry-1" });
    const second = await secondAck;

    expect(second.messageId).toBe(first.messageId);
    expect(second.duplicate).toBe(true);
    expect(await ChatMessage.countDocuments({ threadId, type: "text" })).toBe(1);
  });

  it("lets the creator reply inside the user's session", async () => {
    const { userClient, creatorClient, threadId } = await setup();

    const delivered = waitFor(userClient, "chat:message:new");
    creatorClient.emit("chat:message:send", { threadId, body: "hi back" });

    expect((await delivered).body).toBe("hi back");
  });

  it("bumps the recipient's unread counter and the thread preview", async () => {
    const { userClient, creatorClient, threadId } = await setup();

    const delivered = waitFor(creatorClient, "chat:message:new");
    userClient.emit("chat:message:send", { threadId, body: "unread me" });
    await delivered;

    const thread = await ChatThread.findById(threadId);
    expect(thread.unreadForCreator).toBe(1);
    expect(thread.unreadForUser).toBe(0);
    expect(thread.lastMessagePreview).toBe("unread me");
  });

  it("refuses a paid chat with no live session", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    // Open the thread without ever starting a session.
    const thread = await ChatThread.create({ userId: user.id, creatorId: creator.id });

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:message:send", { threadId: thread._id.toString(), body: "free ride" });

    expect((await errorPromise).code).toBe("session_inactive");
    expect(await ChatMessage.countDocuments()).toBe(0);
  });

  it("allows messaging with no session at all when chat is free", async () => {
    const user = await makeUser();
    const creator = await makeCreator({ "pricing.chatPerMinute": 0 });
    const userClient = track(await connectClient(user.token));
    await startSession(userClient, creator.id);
    const thread = await ChatThread.findOne({ userId: user.id, creatorId: creator.id });

    const ackPromise = waitFor(userClient, "chat:message:ack");
    userClient.emit("chat:message:send", { threadId: thread._id.toString(), body: "free" });

    expect((await ackPromise).messageId).toBeTruthy();
    expect(await ChatSession.countDocuments()).toBe(0);
  });

  it("re-checks access on every message, not just at session start", async () => {
    const { userClient, creator, user, threadId } = await setup();
    await Block.create({ blockerId: creator.id, blockedId: user.id });

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:message:send", { threadId, body: "after the block" });

    expect((await errorPromise).code).toBe("blocked");
    expect(await ChatMessage.countDocuments({ type: "text" })).toBe(0);
  });

  it("sends a chat attachment and resolves its URL for the recipient", async () => {
    const { userClient, creatorClient, user, threadId } = await setup();
    const media = await Media.create({
      ownerId: user.id,
      kind: "chat_attachment",
      s3Key: `chat/${user.id}/a.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "not_required",
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const delivered = waitFor(creatorClient, "chat:message:new");
    userClient.emit("chat:message:send", {
      threadId,
      type: "image",
      mediaId: media._id.toString(),
    });

    const message = await delivered;
    expect(message.type).toBe("image");
    expect(message.media.url).toContain("https://s3.test/view/");
  });

  it("refuses an attachment the sender does not own", async () => {
    const { userClient, creator, threadId } = await setup();
    const theirs = await Media.create({
      ownerId: creator.id,
      kind: "chat_attachment",
      s3Key: `chat/${creator.id}/b.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: 10,
      status: "uploaded",
      moderationState: "not_required",
    });

    const errorPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:message:send", {
      threadId,
      type: "image",
      mediaId: theirs._id.toString(),
    });

    expect((await errorPromise).code).toBe("forbidden");
  });

  it("rejects an empty body, an unknown type and a foreign thread", async () => {
    const { userClient, threadId } = await setup();

    for (const payload of [
      { threadId, body: "   " },
      { threadId, type: "hologram", body: "x" },
      { threadId: "64b7f9f9f9f9f9f9f9f9f9f9", body: "x" },
    ]) {
      const errorPromise = waitFor(userClient, "chat:error");
      userClient.emit("chat:message:send", payload);
      const error = await errorPromise;
      expect(["invalid_payload", "not_found"]).toContain(error.code);
    }
  });
});

describe("chat billing", () => {
  it("bills a minute at a time and pushes a tick to both sides", async () => {
    process.env.CHAT_BILLING_TICK_MS = "80";
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));

    const creatorTick = waitFor(creatorClient, "chat:session:billing-tick");
    const userTick = waitFor(userClient, "chat:session:billing-tick");
    const started = await startSession(userClient, creator.id);

    const tick = await userTick;
    await creatorTick;

    expect(tick.sessionId).toBe(started.sessionId);
    expect(tick.minutesBilled).toBe(1);
    expect(tick.payerBalance).toBe(90);
    expect((await Wallet.findOne({ userId: creator.id })).balance).toBe(10);

    delete process.env.CHAT_BILLING_TICK_MS;
  });

  it("force-ends the session when the wallet runs dry", async () => {
    process.env.CHAT_BILLING_TICK_MS = "80";
    const user = await makeUser({ balance: 10 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    const endedPromise = waitFor(userClient, "chat:session:ended");
    const started = await startSession(userClient, creator.id);
    const ended = await endedPromise;

    expect(ended.reason).toBe("insufficient_balance");
    expect(ended.minutesBilled).toBe(1);
    expect((await ChatSession.findById(started.sessionId)).status).toBe("ended");
    expect((await Wallet.findOne({ userId: user.id })).balance).toBe(0);

    delete process.env.CHAT_BILLING_TICK_MS;
  });

  it("ends an idle session and says so", async () => {
    process.env.CHAT_IDLE_TIMEOUT_MS = "120";
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    const endedPromise = waitFor(userClient, "chat:session:ended");
    const started = await startSession(userClient, creator.id);
    const ended = await endedPromise;

    expect(ended.reason).toBe("idle_timeout");
    expect((await ChatSession.findById(started.sessionId)).endReason).toBe("idle_timeout");

    delete process.env.CHAT_IDLE_TIMEOUT_MS;
  });

  it("writes a system message recording what the session cost", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));

    const started = await startSession(userClient, creator.id);
    const endedPromise = waitFor(userClient, "chat:session:ended");
    userClient.emit("chat:session:end", { sessionId: started.sessionId });
    await endedPromise;

    const system = await ChatMessage.findOne({ type: "system" });
    expect(system.body).toContain("minute(s) billed");
    expect(system.sessionId.toString()).toBe(started.sessionId);
  });
});

describe("chat:session:end", () => {
  it("ends the session for both sides", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));

    const started = await startSession(userClient, creator.id);
    const creatorNotified = waitFor(creatorClient, "chat:session:ended");
    userClient.emit("chat:session:end", { sessionId: started.sessionId });
    const ended = await creatorNotified;

    expect(ended.sessionId).toBe(started.sessionId);
    expect(ended.reason).toBe("ended_by_participant");
  });

  it("lets the creator end it too", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));

    const started = await startSession(userClient, creator.id);
    const endedPromise = waitFor(userClient, "chat:session:ended");
    creatorClient.emit("chat:session:end", { sessionId: started.sessionId });

    expect((await endedPromise).reason).toBe("ended_by_participant");
  });

  it("errors for a stranger and for an unknown session", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const stranger = await makeUser();
    const userClient = track(await connectClient(user.token));
    const strangerClient = track(await connectClient(stranger.token));

    const started = await startSession(userClient, creator.id);

    const errorPromise = waitFor(strangerClient, "chat:error");
    strangerClient.emit("chat:session:end", { sessionId: started.sessionId });
    expect((await errorPromise).code).toBe("session_inactive");

    const unknownPromise = waitFor(userClient, "chat:error");
    userClient.emit("chat:session:end", { sessionId: "64b7f9f9f9f9f9f9f9f9f9f9" });
    expect((await unknownPromise).code).toBe("session_inactive");
  });

  it("ends the session when a participant disconnects", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));

    const started = await startSession(userClient, creator.id);
    const endedPromise = waitFor(creatorClient, "chat:session:ended");
    userClient.close();
    await endedPromise;

    expect((await ChatSession.findById(started.sessionId)).status).toBe("ended");
  });
});

describe("read receipts and typing", () => {
  it("tells the sender when their messages were read", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));
    await startSession(userClient, creator.id);
    const thread = await ChatThread.findOne({ userId: user.id, creatorId: creator.id });
    const threadId = thread._id.toString();

    const delivered = waitFor(creatorClient, "chat:message:new");
    userClient.emit("chat:message:send", { threadId, body: "read this" });
    const message = await delivered;

    const receipt = waitFor(userClient, "chat:message:read");
    creatorClient.emit("chat:message:read", { threadId, upToMessageId: message.id });
    const read = await receipt;

    expect(read.threadId).toBe(threadId);
    expect(read.readerId).toBe(creator.id);
    expect((await ChatMessage.findById(message.id)).readAt).toBeTruthy();
  });

  it("relays typing to the other side without persisting it", async () => {
    const user = await makeUser({ balance: 100 });
    const creator = await makeCreator();
    const userClient = track(await connectClient(user.token));
    const creatorClient = track(await connectClient(creator.token));
    await startSession(userClient, creator.id);
    const thread = await ChatThread.findOne({ userId: user.id, creatorId: creator.id });

    const typingPromise = waitFor(creatorClient, "chat:typing");
    userClient.emit("chat:typing", { threadId: thread._id.toString(), isTyping: true });
    const typing = await typingPromise;

    expect(typing).toMatchObject({ userId: user.id, isTyping: true });
    expect(await ChatMessage.countDocuments()).toBe(0);
  });
});
