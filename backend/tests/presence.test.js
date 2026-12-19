import { describe, it, expect, afterEach } from "@jest/globals";
import { markOnline, markOffline, isOnline, getSocketId, clearAll } from "../src/realtime/presence.js";

afterEach(() => {
  clearAll();
});

describe("presence", () => {
  it("tracks a user as online with their socket id", () => {
    markOnline("user1", "socketA");
    expect(isOnline("user1")).toBe(true);
    expect(getSocketId("user1")).toBe("socketA");
  });

  it("treats an untracked user as offline", () => {
    expect(isOnline("ghost")).toBe(false);
    expect(getSocketId("ghost")).toBeUndefined();
  });

  it("removes a user on markOffline", () => {
    markOnline("user1", "socketA");
    markOffline("user1");
    expect(isOnline("user1")).toBe(false);
  });

  it("normalizes ObjectId-like inputs via toString", () => {
    const fakeObjectId = { toString: () => "abc123" };
    markOnline(fakeObjectId, "socketB");
    expect(isOnline("abc123")).toBe(true);
  });
});
