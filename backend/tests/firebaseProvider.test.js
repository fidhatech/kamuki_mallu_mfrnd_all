import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";

// The SDK is mocked at the module boundary — the provider's own logic (batching, dead-token
// detection, payload shaping, the unconfigured no-op) runs for real, with no network.
const sendEachForMulticast = jest.fn();
const initializeApp = jest.fn(() => ({ name: "fidha-push" }));
jest.unstable_mockModule("firebase-admin/app", () => ({
  initializeApp,
  cert: (c) => c,
  getApps: () => [],
}));
jest.unstable_mockModule("firebase-admin/messaging", () => ({
  getMessaging: () => ({ sendEachForMulticast }),
}));

const firebase = await import("../src/services/push/providers/firebase.js");
const { default: appLogger } = await import("../src/utils/appLogger.js");

const configure = () => {
  process.env.FIREBASE_PROJECT_ID = "fidha-test";
  process.env.FIREBASE_CLIENT_EMAIL = "push@fidha-test.iam.gserviceaccount.com";
  process.env.FIREBASE_PRIVATE_KEY = "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n";
};

const allOk = ({ tokens }) =>
  Promise.resolve({
    successCount: tokens.length,
    failureCount: 0,
    responses: tokens.map(() => ({ success: true })),
  });

beforeEach(() => {
  firebase._reset();
  sendEachForMulticast.mockReset();
  initializeApp.mockClear();
});

afterEach(() => {
  delete process.env.FIREBASE_PROJECT_ID;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
});

describe("firebase push provider — unconfigured", () => {
  it("is a silent no-op that warns exactly once and never touches the SDK", async () => {
    const warn = jest.spyOn(appLogger, "warn").mockImplementation(() => {});
    expect(firebase.isConfigured()).toBe(false);

    const first = await firebase.send({ tokens: ["a"], data: { type: "call" } });
    const second = await firebase.send({ tokens: ["b"], data: { type: "call" } });

    expect(first).toEqual({ skipped: true, successCount: 0, failureCount: 0, invalidTokens: [] });
    expect(second.skipped).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(initializeApp).not.toHaveBeenCalled();
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("needs all three credentials", () => {
    process.env.FIREBASE_PROJECT_ID = "p";
    process.env.FIREBASE_CLIENT_EMAIL = "e";
    expect(firebase.isConfigured()).toBe(false);
    process.env.FIREBASE_PRIVATE_KEY = "k";
    expect(firebase.isConfigured()).toBe(true);
  });
});

describe("firebase push provider — configured", () => {
  beforeEach(configure);

  it("unescapes the one-line private key before handing it to the SDK", async () => {
    sendEachForMulticast.mockImplementation(allOk);
    await firebase.send({ tokens: ["t"], data: {} });
    const { credential } = initializeApp.mock.calls[0][0];
    expect(credential.privateKey).toBe("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n");
  });

  it("batches at FCM's 500-token multicast limit and de-duplicates tokens", async () => {
    sendEachForMulticast.mockImplementation(allOk);
    const tokens = Array.from({ length: 1200 }, (_, i) => `tok-${i}`);

    const res = await firebase.send({ tokens: [...tokens, "tok-0", "tok-1"], data: { type: "new_content" } });

    const sizes = sendEachForMulticast.mock.calls.map(([msg]) => msg.tokens.length);
    expect(sizes).toEqual([500, 500, 200]);
    expect(res).toMatchObject({ skipped: false, successCount: 1200, failureCount: 0, invalidTokens: [] });
  });

  it("reports only permanently dead tokens for pruning, never transient failures", async () => {
    sendEachForMulticast.mockResolvedValue({
      successCount: 1,
      failureCount: 3,
      responses: [
        { success: true },
        { success: false, error: { code: "messaging/registration-token-not-registered" } },
        { success: false, error: { code: "messaging/invalid-registration-token" } },
        { success: false, error: { code: "messaging/internal-error" } },
      ],
    });

    const res = await firebase.send({ tokens: ["ok", "gone", "bad", "flaky"], data: {} });

    expect(res.invalidTokens).toEqual(["gone", "bad"]);
    expect(res.failureCount).toBe(3);
  });

  it("sends data-only messages with every value stringified, plus android delivery options", async () => {
    sendEachForMulticast.mockImplementation(allOk);

    await firebase.send({
      tokens: ["t"],
      data: { type: "call", expiresAt: 123, flag: true, nested: { a: 1 }, skip: undefined, none: null },
      priority: "high",
      ttlMs: 30000,
      collapseKey: "chat_1",
    });

    const [msg] = sendEachForMulticast.mock.calls[0];
    expect(msg.notification).toBeUndefined();
    expect(msg.data).toEqual({ type: "call", expiresAt: "123", flag: "true", nested: '{"a":1}' });
    expect(msg.android).toEqual({ priority: "high", ttl: 30000, collapseKey: "chat_1" });
  });

  it("propagates an outright SDK failure so the caller can log it", async () => {
    sendEachForMulticast.mockRejectedValue(new Error("app/invalid-credential"));
    await expect(firebase.send({ tokens: ["t"], data: {} })).rejects.toThrow("app/invalid-credential");
  });
});
