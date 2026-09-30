import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import http from "node:http";
import { Server } from "socket.io";
import { io as ioClient } from "socket.io-client";
import { connectTestReplSet, clearTestReplSet, closeTestReplSet } from "./helpers/testDbReplSet.js";
import { socketAuthMiddleware } from "../src/realtime/socketAuth.js";
import { registerCallHandlers } from "../src/realtime/callHandlers.js";
import { markOnline, markOffline, clearAll as clearPresence } from "../src/realtime/presence.js";
import { clearAll as clearRegistry } from "../src/realtime/callRegistry.js";
import { provisionUser, sanitizeUser, signToken } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Wallet from "../src/models/Wallet.js";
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
  await connectTestReplSet();
  await startServer();
});

afterEach(async () => {
  await clearTestReplSet();
  clearPresence();
  clearRegistry();
});

afterAll(async () => {
  await stopServer();
  await closeTestReplSet();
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

const acceptCall = async (callerClient, providerClient, providerId, callType = "audio") => {
  const ringPromise = waitFor(providerClient, "call:ring");
  callerClient.emit("call:initiate", { providerId, callType });
  const ring = await ringPromise;

  const acceptedCallerPromise = waitFor(callerClient, "call:accepted");
  const acceptedProviderPromise = waitFor(providerClient, "call:accepted");
  providerClient.emit("call:accept", { callId: ring.callId });
  await acceptedCallerPromise;
  await acceptedProviderPromise;

  return ring.callId;
};

describe("call billing", () => {
  it("debits the caller and credits the provider on each tick, pushing call:billing-tick", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    const [callerTick, providerTick] = await Promise.all([
      waitFor(callerClient, "call:billing-tick"),
      waitFor(providerClient, "call:billing-tick"),
    ]);

    expect(callerTick).toEqual({ callId, minutesBilled: 1, blockSeconds: 60, callerBalance: 990 });
    // The creator's tick never carries the caller's balance or price — only their earnings.
    expect(providerTick).toEqual({ callId, minutesBilled: 1, blockSeconds: 60, earnedSoFar: 10 });

    const callerWallet = await Wallet.findOne({ userId: caller.id });
    const providerWallet = await Wallet.findOne({ userId: provider.id });
    expect(callerWallet.balance).toBe(990);
    expect(providerWallet.balance).toBe(10);

    const call = await Call.findById(callId);
    expect(call.minutesBilled).toBe(1);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });

  it("bills a video call at the video rate, not the audio rate", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider");
    await ServiceProviderProfile.findOneAndUpdate(
      { userId: provider.id },
      { "pricing.audioPerMinute": 10, "pricing.videoPerMinute": 30 },
    );
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(
      callerClient,
      providerClient,
      provider.id,
      "video",
    );

    const tick = await waitFor(callerClient, "call:billing-tick");
    expect(tick.callerBalance).toBe(970); // 1000 - 30 (video rate)

    const call = await Call.findById(callId);
    expect(call.ratePerMinuteSnapshot).toBe(30);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });

  it("accumulates minutesBilled across multiple ticks", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");
    const secondTick = await waitFor(callerClient, "call:billing-tick");
    expect(secondTick.minutesBilled).toBe(2);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });

  it("force-ends the call with reason insufficient_balance when a tick can't be afforded", async () => {
    const caller = await makeUser("user", { balance: 10 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");

    const ended = await waitFor(callerClient, "call:ended");
    expect(ended.reason).toBe("insufficient_balance");

    const call = await Call.findById(callId);
    expect(call.status).toBe("ended");
    expect(call.endReason).toBe("insufficient_balance");

    callerClient.close();
    providerClient.close();
  });

  it("never bills the trailing partial minute", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 10 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    await waitFor(callerClient, "call:billing-tick");

    const endedPromise = waitFor(providerClient, "call:ended");
    callerClient.emit("call:end", { callId });
    await endedPromise;

    const callerWallet = await Wallet.findOne({ userId: caller.id });
    expect(callerWallet.balance).toBe(990);

    const call = await Call.findById(callId);
    expect(call.minutesBilled).toBe(1);

    callerClient.close();
    providerClient.close();
  });

  it("never starts billing for a free call (ratePerMinuteSnapshot 0)", async () => {
    const caller = await makeUser("user", { balance: 1000 });
    const provider = await makeUser("service_provider", { ratePerMinute: 0 });
    const callerClient = await connectClient(caller.token);
    const providerClient = await connectClient(provider.token);

    const callId = await acceptCall(callerClient, providerClient, provider.id);

    let tickFired = false;
    callerClient.once("call:billing-tick", () => {
      tickFired = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tickFired).toBe(false);

    callerClient.emit("call:end", { callId });
    callerClient.close();
    providerClient.close();
  });
});
