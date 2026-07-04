import { describe, it, expect, afterEach } from "@jest/globals";
import {
  registerCall,
  getCall,
  removeCall,
  setTimeoutHandle,
  setBillingInterval,
  setStatus,
  isUserBusy,
  findCallByUser,
  clearAll,
} from "../src/realtime/callRegistry.js";

afterEach(() => {
  clearAll();
});

describe("callRegistry", () => {
  it("registers a call with ringing status and no timeout or billing handle", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    expect(getCall("call1")).toEqual({
      callerId: "u1",
      providerId: "u2",
      status: "ringing",
      timeoutHandle: null,
      billingIntervalHandle: null,
    });
  });

  it("returns undefined for an unknown callId", () => {
    expect(getCall("ghost")).toBeUndefined();
  });

  it("removes a call", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    removeCall("call1");
    expect(getCall("call1")).toBeUndefined();
  });

  it("updates the timeout handle on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setTimeoutHandle("call1", "handle-123");
    expect(getCall("call1").timeoutHandle).toBe("handle-123");
  });

  it("updates the billing interval handle on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setBillingInterval("call1", "interval-456");
    expect(getCall("call1").billingIntervalHandle).toBe("interval-456");
  });

  it("updates status on an existing entry", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    setStatus("call1", "ongoing");
    expect(getCall("call1").status).toBe("ongoing");
  });

  it("reports a user busy if they are the caller or provider of any active call", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    expect(isUserBusy("u1")).toBe(true);
    expect(isUserBusy("u2")).toBe(true);
    expect(isUserBusy("u3")).toBe(false);
  });

  it("finds a call by participant id", () => {
    registerCall("call1", { callerId: "u1", providerId: "u2" });
    const found = findCallByUser("u2");
    expect(found.callId).toBe("call1");
    expect(found.entry.callerId).toBe("u1");
  });

  it("returns undefined from findCallByUser when the user has no active call", () => {
    expect(findCallByUser("ghost")).toBeUndefined();
  });
});
