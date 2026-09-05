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
  const user = sanitizeUser(
    await provisionUser({
      phone: uniquePhone(),
      name: role,
      role,
    })
  );
  if (role === "service_provider" && ratePerMinute !== undefined) {
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: user.id },
      { "pricing.audioPerMinute": ratePerMinute, "pricing.videoPerMinute": ratePerMinute },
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
