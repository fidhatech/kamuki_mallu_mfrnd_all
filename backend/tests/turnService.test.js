import { describe, it, expect, beforeAll } from "@jest/globals";
import crypto from "node:crypto";
import { generateTurnCredentials } from "../src/services/turnService.js";

beforeAll(() => {
  process.env.TURN_SECRET = "test-turn-secret";
  process.env.TURN_HOST = "turn.test.local";
});

describe("generateTurnCredentials", () => {
  it("returns a STUN and TURN ice server with a valid HMAC credential", () => {
    const result = generateTurnCredentials("user123", 60);
    expect(result.ttl).toBe(60);
    expect(result.iceServers).toHaveLength(2);

    const [stun, turn] = result.iceServers;
    expect(stun.urls).toBe("stun:turn.test.local:3478");
    expect(turn.urls).toBe("turn:turn.test.local:3478");
    expect(turn.username).toContain(":user123");

    const expectedCredential = crypto
      .createHmac("sha1", "test-turn-secret")
      .update(turn.username)
      .digest("base64");
    expect(turn.credential).toBe(expectedCredential);
  });

  it("embeds a username timestamp matching the configured TTL", () => {
    const before = Math.floor(Date.now() / 1000);
    const result = generateTurnCredentials("user123", 120);
    const after = Math.floor(Date.now() / 1000);
    const [, turn] = result.iceServers;
    const embeddedExpiry = parseInt(turn.username.split(":")[0], 10);
    expect(embeddedExpiry).toBeGreaterThanOrEqual(before + 120);
    expect(embeddedExpiry).toBeLessThanOrEqual(after + 120);
  });

  it("throws if TURN_SECRET is not set", () => {
    const original = process.env.TURN_SECRET;
    delete process.env.TURN_SECRET;
    expect(() => generateTurnCredentials("user123")).toThrow();
    process.env.TURN_SECRET = original;
  });
});
