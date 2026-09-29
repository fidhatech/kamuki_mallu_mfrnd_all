import { describe, it, expect, beforeEach } from "@jest/globals";
import { requireAuth, requireRole } from "../src/middlewares/auth.js";
import { signToken } from "../src/services/authService.js";
import { AppError } from "../src/utils/AppError.js";

const mockRes = () => ({});

describe("requireAuth", () => {
  let next;
  beforeEach(() => {
    next = (...args) => {
      next.calledWith = args;
    };
  });

  it("attaches req.user on a valid token", () => {
    const token = signToken({ id: "user1", role: "user" });
    const req = { headers: { authorization: `Bearer ${token}` } };
    requireAuth(req, mockRes(), next);
    expect(req.user).toEqual({ id: "user1", role: "user" });
    expect(next.calledWith).toEqual([]);
  });

  it("rejects a missing Authorization header", () => {
    const req = { headers: {} };
    requireAuth(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(401);
  });

  it("falls back to the admin session cookie when there's no Authorization header", () => {
    const token = signToken({ id: "admin1", role: "admin" });
    const req = { headers: { cookie: `theme=dark; fidha_admin_session=${token}` } };
    requireAuth(req, mockRes(), next);
    expect(req.user).toEqual({ id: "admin1", role: "admin" });
    expect(next.calledWith).toEqual([]);
  });

  it("rejects a malformed token", () => {
    const req = { headers: { authorization: "Bearer not-a-real-token" } };
    requireAuth(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(401);
  });
});

describe("requireRole", () => {
  let next;
  beforeEach(() => {
    next = (...args) => {
      next.calledWith = args;
    };
  });

  it("allows a matching role through", () => {
    const req = { user: { id: "u1", role: "service_provider" } };
    requireRole("service_provider")(req, mockRes(), next);
    expect(next.calledWith).toEqual([]);
  });

  it("rejects a non-matching role", () => {
    const req = { user: { id: "u1", role: "user" } };
    requireRole("service_provider", "admin")(req, mockRes(), next);
    expect(next.calledWith[0]).toBeInstanceOf(AppError);
    expect(next.calledWith[0].status).toBe(403);
  });
});
