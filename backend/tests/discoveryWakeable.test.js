import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// Push is "configured" so a registered device counts as a phone a call can ring. No test
// reaches FCM or APNs.
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/push/providers/firebase.js", () => ({
  name: "firebase",
  MULTICAST_LIMIT: 500,
  isConfigured,
  projectId: () => "fidha-test",
  send: jest.fn(async () => ({ successCount: 0, failureCount: 0, invalidTokens: [] })),
}));
jest.unstable_mockModule("../src/services/push/providers/apns.js", () => ({
  name: "apns",
  isConfigured: jest.fn(() => false),
  send: jest.fn(),
}));

const { createApp } = await import("../src/app.js");
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { default: Device } = await import("../src/models/Device.js");
const { clearAll: clearPresence } = await import("../src/realtime/presence.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();

let phoneSeq = 0;
const uniquePhone = () => `+9192${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let userToken;

// No socket: the app is backgrounded or killed. Only a device row can make them reachable.
const makeAwayCreator = async (availability = {}, { device = true } = {}) => {
  const account = await provisionUser({ phone: uniquePhone(), name: "Creator", role: "service_provider" });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    {
      "verification.state": "approved",
      "availability.acceptingAudioCalls": true,
      "availability.acceptingVideoCalls": true,
      "availability.acceptingChats": true,
      ...Object.fromEntries(Object.entries(availability).map(([k, v]) => [`availability.${k}`, v])),
    }
  );
  if (device) await Device.create({ userId: account._id, token: `token-${account._id}`, platform: "android" });
  return account;
};

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  isConfigured.mockReturnValue(true);
  clearPresence();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("a creator whose app is not running", () => {
  it("is listed as online while a switch is on and a push can ring their phone", async () => {
    const creator = await makeAwayCreator();

    const res = await asUser(request(app).get("/api/creators"));

    expect(res.status).toBe(200);
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0]).toMatchObject({ id: creator._id.toString(), online: true });

    const profile = await asUser(request(app).get(`/api/creators/${creator._id}`));
    expect(profile.body.online).toBe(true);
  });

  it("is not listed with every switch off", async () => {
    const creator = await makeAwayCreator({
      acceptingAudioCalls: false,
      acceptingVideoCalls: false,
      acceptingCalls: false,
      acceptingChats: false,
    });

    const res = await asUser(request(app).get("/api/creators"));
    expect(res.body.creators).toEqual([]);

    const profile = await asUser(request(app).get(`/api/creators/${creator._id}`));
    expect(profile.body.online).toBe(false);
  });

  it("is not listed without a device, or with push unconfigured", async () => {
    await makeAwayCreator({}, { device: false });
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toEqual([]);

    await makeAwayCreator();
    isConfigured.mockReturnValue(false);
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toEqual([]);
  });
});
