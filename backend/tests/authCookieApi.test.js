import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { hashPassword, resetLoginThrottle } = await import("../src/services/authService.js");
const { SESSION_COOKIE } = await import("../src/utils/authCookie.js");

const app = createApp();

beforeAll(async () => {
  await connectTestDb();
});
beforeEach(async () => {
  resetLoginThrottle();
  await User.create({ email: "admin@fidha.test", passwordHash: await hashPassword("s3cret"), name: "Admin", role: "admin" });
});
afterEach(async () => {
  await clearTestDb();
});
afterAll(async () => {
  await closeTestDb();
});

const login = () => request(app).post("/api/auth/login").send({ email: "admin@fidha.test", password: "s3cret" });
const sessionCookie = (res) => (res.headers["set-cookie"] ?? []).find((c) => c.startsWith(`${SESSION_COOKIE}=`));

describe("admin session cookie", () => {
  it("is set on login as HttpOnly, SameSite=Strict and scoped to /api", async () => {
    const cookie = sessionCookie(await login().expect(200));
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api/);
  });

  it("authenticates a request on its own, with no Authorization header", async () => {
    const cookie = sessionCookie(await login()).split(";")[0];
    const res = await request(app).get("/api/auth/me").set("Cookie", cookie).expect(200);
    expect(res.body.user.role).toBe("admin");
  });

  it("still accepts a Bearer token, for the app and the static /admin page", async () => {
    const { token } = (await login()).body;
    await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
  });

  it("is cleared by logout", async () => {
    const cleared = sessionCookie(await request(app).post("/api/auth/logout").expect(204));
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("isn't set when the sign-in fails", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "admin@fidha.test", password: "nope" }).expect(401);
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("rejects a forged cookie", async () => {
    await request(app).get("/api/auth/me").set("Cookie", `${SESSION_COOKIE}=not-a-token`).expect(401);
  });
});
