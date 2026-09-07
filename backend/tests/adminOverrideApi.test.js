import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms,
  sendWhatsApp,
}));

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: AuthAuditLog } = await import("../src/models/AuthAuditLog.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let adminId;
let userToken;

const makeCreator = () =>
  provisionUser({ phone: uniquePhone(), name: "Override One", role: "service_provider" });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminId = admin._id.toString();
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("PATCH /api/admin/creators/:id/pricing", () => {
  it("overrides a creator's prices and writes an audit row", async () => {
    const creator = await makeCreator();

    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/pricing`)
    ).send({ audioPerMinute: 15, chatPerMinute: 3 });

    expect(res.status).toBe(200);
    expect(res.body.pricing).toMatchObject({ audioPerMinute: 15, chatPerMinute: 3 });

    const rows = await AuthAuditLog.find({ action: "admin_override_creator" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: expect.anything(),
      meta: { creatorId: creator._id.toString(), section: "pricing" },
    });
    expect(rows[0].actorId.toString()).toBe(adminId);
    expect(rows[0].meta.fields.sort()).toEqual(["audioPerMinute", "chatPerMinute"]);
    expect(rows[0].meta.values).toEqual({ audioPerMinute: 15, chatPerMinute: 3 });
  });

  it("rejects a fractional price with the same validation providerProfileService uses", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/pricing`)
    ).send({ audioPerMinute: 2.5 });
    expect(res.status).toBe(400);
  });

  it("404s a non-creator id, 400s a malformed one, 403s a non-admin", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (
        await asAdmin(request(app).patch(`${BASE}/creators/${plainUser._id}/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await asAdmin(request(app).patch(`${BASE}/creators/nope/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(400);

    const creator = await makeCreator();
    expect(
      (
        await asUser(request(app).patch(`${BASE}/creators/${creator._id}/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(403);
  });
});

describe("PATCH /api/admin/creators/:id/access", () => {
  it("overrides access modes", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/access`)
    ).send({ audio: "subscribers_only" });
    expect(res.status).toBe(200);
    expect(res.body.access.audio).toBe("subscribers_only");
  });

  it("rejects an unknown access mode", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/access`)
    ).send({ audio: "sometimes" });
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/admin/creators/:id/availability", () => {
  it("overrides availability toggles", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/availability`)
    ).send({ acceptingCalls: false });
    expect(res.status).toBe(200);
    expect(res.body.availability.acceptingCalls).toBe(false);
  });
});

describe("PATCH /api/admin/creators/:id/profile", () => {
  it("overrides profile text fields", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/profile`)
    ).send({ displayName: "Renamed By Admin", bio: "edited" });
    expect(res.status).toBe(200);
    expect(res.body.displayName).toBe("Renamed By Admin");
    expect(res.body.bio).toBe("edited");
  });

  it("rejects an empty body the same way the creator's own route does", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/profile`)
    ).send({});
    expect(res.status).toBe(400);
  });
});
