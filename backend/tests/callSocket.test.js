import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import http from "node:http";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { socketAuthMiddleware } from "../src/realtime/socketAuth.js";
import { registerCallHandlers } from "../src/realtime/callHandlers.js";
import { markOnline, markOffline, clearAll as clearPresence } from "../src/realtime/presence.js";
import { clearAll as clearRegistry } from "../src/realtime/callRegistry.js";
import { provisionUser, sanitizeUser, signToken } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Block from "../src/models/Block.js";
import Subscription from "../src/models/Subscription.js";
import Call from "../src/models/Call.js";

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
      registerCallHandlers(io, socket);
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

beforeAll(async () => {
  await connectTestDb();
  await startServer();
});

afterEach(async () => {
  await clearTestDb();
  clearPresence();
  clearRegistry();
});

afterAll(async () => {
  await stopServer();
  await closeTestDb();
});

// Phone is the identity now; each fixture needs a distinct one.
let phoneSeq = 0;
const uniquePhone = () => `+9198${String(70000000 + (phoneSeq += 1)).slice(0, 8)}`;

const makeUser = async (role, { ratePerMinute, balance } = {}) => {
  const user = await sanitizeUser(
    await provisionUser({
      phone: uniquePhone(),
      name: role,
      role,
    })
  );
  if (role === "service_provider") {
    // Phase 5 runs every call through accessService, and only an APPROVED creator is
    // callable — an unapproved one is indistinguishable from an absent one. Fixtures are
    // approved so these tests keep exercising the signaling and billing paths they are
    // about; the refusal paths have their own tests.
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: user.id },
      {
        "verification.state": "approved",
        ...(ratePerMinute === undefined
          ? {}
          : {
              "pricing.audioPerMinute": ratePerMinute,
              "pricing.videoPerMinute": ratePerMinute,
            }),
      },
    );
  }
  if (balance) {
    await applyTransaction(user.id, "seed", balance);
  }
  const token = signToken({ id: user.id, role: user.role });
  return { ...user, token };
};

describe("call signaling", () => {
  it("completes the full happy path: initiate -> ring -> accept -> offer/answer/ice -> end", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });

    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;
    expect(ring.callerId).toBe(caller.id);
    expect(ring.callType).toBe("audio");

    const acceptedCallerPromise = waitFor(callerClient, "call:accepted");
    const acceptedProviderPromise = waitFor(providerClient, "call:accepted");
    providerClient.emit("call:accept", { callId: ring.callId });
    await acceptedCallerPromise;
    await acceptedProviderPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("ongoing");
    expect(call.startedAt).not.toBeNull();

    const offerReceived = waitFor(providerClient, "call:offer");
    callerClient.emit("call:offer", { callId: ring.callId, payload: { sdp: "fake-offer" } });
    const offerEvent = await offerReceived;
    expect(offerEvent.payload.sdp).toBe("fake-offer");

    const answerReceived = waitFor(callerClient, "call:answer");
    providerClient.emit("call:answer", { callId: ring.callId, payload: { sdp: "fake-answer" } });
    const answerEvent = await answerReceived;
    expect(answerEvent.payload.sdp).toBe("fake-answer");

    const iceReceived = waitFor(providerClient, "call:ice-candidate");
    callerClient.emit("call:ice-candidate", { callId: ring.callId, payload: { candidate: "fake" } });
    await iceReceived;

    const endedPromise = waitFor(providerClient, "call:ended");
    callerClient.emit("call:end", { callId: ring.callId });
    await endedPromise;

    const endedCall = await Call.findById(ring.callId);
    expect(endedCall.status).toBe("ended");
    expect(endedCall.endedAt).not.toBeNull();

    callerClient.close();
    providerClient.close();
  });

  it("rejects a call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "video" });
    const ring = await ringPromise;

    const rejectedPromise = waitFor(callerClient, "call:rejected");
    providerClient.emit("call:reject", { callId: ring.callId });
    await rejectedPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("rejected");

    callerClient.close();
    providerClient.close();
  });

  it("errors with provider_offline when the target has no active socket", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("provider_offline");

    callerClient.close();
  });

  it("errors with not_found for a nonexistent or non-provider target", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const otherUser = await makeUser("user", {});
    const callerClient = await connectClient(caller.token);
    const otherClient = await connectClient(otherUser.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: otherUser.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("not_found");

    callerClient.close();
    otherClient.close();
  });

  it("errors with insufficient_balance when the caller can't afford one minute", async () => {
    const caller = await makeUser("user", { balance: 5 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("insufficient_balance");

    callerClient.close();
    providerClient.close();
  });

  it("errors with busy when the provider is already in a call", async () => {
    const caller1 = await makeUser("user", { balance: 1000 });
    const caller2 = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const caller1Client = await connectClient(caller1.token);
    const caller2Client = await connectClient(caller2.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    caller1Client.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    await ringPromise;

    const errorPromise = waitFor(caller2Client, "call:error");
    caller2Client.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("busy");

    caller1Client.close();
    caller2Client.close();
    providerClient.close();
  });

  it("times out an unanswered ring as missed", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const missed = await waitFor(callerClient, "call:missed");
    expect(missed.callId).toBe(ring.callId);

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("missed");

    callerClient.close();
    providerClient.close();
  });

  it("cleans up and notifies the peer when the provider disconnects mid-call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const acceptedPromise = waitFor(callerClient, "call:accepted");
    providerClient.emit("call:accept", { callId: ring.callId });
    await acceptedPromise;

    const endedPromise = waitFor(callerClient, "call:ended");
    providerClient.close();
    await endedPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("ended");

    callerClient.close();
  });

  it("notifies the provider as cancelled when the caller disconnects while ringing", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const cancelledPromise = waitFor(providerClient, "call:cancelled");
    callerClient.close();
    await cancelledPromise;

    const call = await Call.findById(ring.callId);
    expect(call.status).toBe("cancelled");

    providerClient.close();
  });

  it("rejects relay events referencing an unknown callId", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const callerClient = await connectClient(caller.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:offer", { callId: "000000000000000000000000", payload: {} });
    const error = await errorPromise;
    expect(error.code).toBe("not_found");

    callerClient.close();
  });

  it("rejects a relay event from a socket that isn't a participant of that call", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const eavesdropper = await makeUser("user", { balance: 1000 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);
    const eavesdropperClient = await connectClient(eavesdropper.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const ring = await ringPromise;

    const errorPromise = waitFor(eavesdropperClient, "call:error");
    eavesdropperClient.emit("call:offer", { callId: ring.callId, payload: {} });
    const error = await errorPromise;
    expect(error.code).toBe("forbidden");

    callerClient.close();
    providerClient.close();
    eavesdropperClient.close();
  });

  it("rejects initiating a call with yourself as the provider", async () => {
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const providerClient = await connectClient(provider.token);

    const errorPromise = waitFor(providerClient, "call:error");
    providerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const error = await errorPromise;
    expect(error.code).toBe("invalid_payload");

    providerClient.close();
  });
});

// Phase 5: call:initiate runs the central access check, so a call is refused for exactly the
// same reasons chat and content are — and the error code IS the verdict's reason, so the app
// can render the right call to action without parsing a message.
describe("call access checks", () => {
  const expectRefusal = async (caller, provider, code, callType = "audio") => {
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const errorPromise = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType });
    const error = await errorPromise;

    expect(error.code).toBe(code);
    expect(await Call.countDocuments()).toBe(0);

    callerClient.close();
    providerClient.close();
  };

  it.each(["unverified", "pending", "rejected"])(
    "refuses a call to a creator in state %s",
    async (state) => {
      const caller = await makeUser("user", { balance: 1000 });
      const provider = await makeUser("service_provider", { ratePerMinute: 10 });
      await ServiceProviderProfile.findOneAndUpdate(
        { userId: provider.id },
        { "verification.state": state },
      );

      await expectRefusal(caller, provider, "creator_unavailable");
    },
  );

  it("refuses a call when the creator has stopped accepting calls", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: provider.id },
      { "availability.acceptingCalls": false },
    );

    await expectRefusal(caller, provider, "creator_unavailable");
  });

  it("refuses a call in both blocking directions", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });

    await Block.create({ blockerId: provider.id, blockedId: caller.id });
    await expectRefusal(caller, provider, "blocked");

    await Block.deleteMany({});
    await Block.create({ blockerId: caller.id, blockedId: provider.id });
    await expectRefusal(caller, provider, "blocked");
  });

  it("refuses a subscribers_only call from a non-subscriber, and allows it once subscribed", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: provider.id },
      { "access.video": "subscribers_only" },
    );

    await expectRefusal(caller, provider, "subscription_required", "video");

    await Subscription.create({
      userId: caller.id,
      creatorId: provider.id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });

    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);
    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "video" });
    await ringPromise;

    expect(await Call.countDocuments()).toBe(1);
    callerClient.close();
    providerClient.close();
  });

  it("still refuses an audio call the caller cannot afford", async () => {
    const caller = await makeUser("user", { balance: 5 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });

    await expectRefusal(caller, provider, "insufficient_balance");
  });
});

// A call can now be answered from two places at once — the native lock-screen call UI and the
// in-app ring screen — and a creator's phone can come back after the ring is over. None of that
// may bill twice or leave a screen ringing.
describe("ring races", () => {
  const ring = async ({ ratePerMinute = 0 } = {}) => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);
    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const { callId } = await ringPromise;
    return { callerClient, providerClient, callId };
  };

  it("refuses a second accept instead of starting a second billing loop", async () => {
    const { callerClient, providerClient, callId } = await ring();
    const accepted = waitFor(callerClient, "call:accepted");
    providerClient.emit("call:accept", { callId });
    await accepted;

    const error = waitFor(providerClient, "call:error");
    providerClient.emit("call:accept", { callId });
    expect((await error).code).toBe("call_unavailable");
    expect((await Call.findById(callId)).status).toBe("ongoing");

    callerClient.close();
    providerClient.close();
  });

  it("answers an accept for a call that no longer exists with call_unavailable", async () => {
    const provider = await makeUser("service_provider");
    const providerClient = await connectClient(provider.token);
    const error = waitFor(providerClient, "call:error");
    providerClient.emit("call:accept", { callId: "0123456789abcdef01234567" });
    expect((await error).code).toBe("call_unavailable");
    providerClient.close();
  });

  it("tells the creator's open ring screen when the ring times out", async () => {
    const { callerClient, providerClient, callId } = await ring();
    const providerMissed = waitFor(providerClient, "call:missed");
    await waitFor(callerClient, "call:missed");
    expect((await providerMissed).callId).toBe(callId);
    expect((await Call.findById(callId)).status).toBe("missed");
    callerClient.close();
    providerClient.close();
  });

  it("records a hang-up while still ringing as cancelled, not ended", async () => {
    const { callerClient, providerClient, callId } = await ring({ ratePerMinute: 10 });
    let providerSawEnded = false;
    providerClient.on("call:ended", () => {
      providerSawEnded = true;
    });
    const cancelled = waitFor(providerClient, "call:cancelled");
    callerClient.emit("call:end", { callId });
    expect((await cancelled).callId).toBe(callId);

    const call = await Call.findById(callId);
    expect(call.status).toBe("cancelled");
    expect(call.endedAt).toBeUndefined();
    expect(providerSawEnded).toBe(false);

    // Gone from the registry: the creator is free for the next call.
    const again = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", {
      providerId: (await Call.findById(callId)).providerId.toString(),
      callType: "audio",
    });
    await again;
    callerClient.close();
    providerClient.close();
  });
});

describe("going offline after unanswered calls", () => {
  // Rings the creator once and lets `answer` decide what happens; resolves once it is over.
  const ringOnce = async (callerClient, providerClient, provider, answer) => {
    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    const { callId } = await ringPromise;
    if (answer === "reject") {
      const rejected = waitFor(callerClient, "call:rejected");
      providerClient.emit("call:reject", { callId });
      await rejected;
    } else {
      const accepted = waitFor(callerClient, "call:accepted");
      providerClient.emit("call:accept", { callId });
      await accepted;
      const ended = waitFor(callerClient, "call:ended");
      callerClient.emit("call:end", { callId });
      await ended;
    }
    // The count is written after the caller hears back; let it land.
    await new Promise((r) => setTimeout(r, 50));
  };

  const availabilityOf = async (provider) =>
    (await ServiceProviderProfile.findOne({ userId: provider.id })).availability;

  it("switches every toggle off after three cut calls in a row and tells the creator's app", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    await ringOnce(callerClient, providerClient, provider, "reject");
    await ringOnce(callerClient, providerClient, provider, "reject");
    expect((await availabilityOf(provider)).missedCallStreak).toBe(2);
    expect((await availabilityOf(provider)).acceptingCalls).toBe(true);

    const changed = waitFor(providerClient, "availability:changed");
    await ringOnce(callerClient, providerClient, provider, "reject");
    const event = await changed;
    expect(event).toMatchObject({
      reason: "missed_calls",
      missedCalls: 3,
      availability: { acceptingCalls: false, acceptingAudioCalls: false, acceptingVideoCalls: false, acceptingChats: false },
    });

    const availability = await availabilityOf(provider);
    expect(availability).toMatchObject({
      acceptingAudioCalls: false,
      acceptingVideoCalls: false,
      acceptingChats: false,
      missedCallStreak: 0,
    });
    expect(availability.autoOfflineAt).toBeInstanceOf(Date);

    // And they are no longer callable.
    const error = waitFor(callerClient, "call:error");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    expect((await error).code).toBe("creator_unavailable");

    callerClient.close();
    providerClient.close();
  });

  it("starts the count over when the creator answers", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    await ringOnce(callerClient, providerClient, provider, "reject");
    await ringOnce(callerClient, providerClient, provider, "reject");
    await ringOnce(callerClient, providerClient, provider, "accept");
    expect((await availabilityOf(provider)).missedCallStreak).toBe(0);
    await ringOnce(callerClient, providerClient, provider, "reject");

    expect(await availabilityOf(provider)).toMatchObject({ acceptingCalls: true, missedCallStreak: 1 });

    callerClient.close();
    providerClient.close();
  });

  it("counts a ring that times out unanswered", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const ringPromise = waitFor(providerClient, "call:ring");
    callerClient.emit("call:initiate", { providerId: provider.id, callType: "audio" });
    await ringPromise;
    await waitFor(callerClient, "call:missed");
    await new Promise((r) => setTimeout(r, 50));

    expect((await availabilityOf(provider)).missedCallStreak).toBe(1);

    callerClient.close();
    providerClient.close();
  });
});
