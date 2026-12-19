import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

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
const { default: Block } = await import("../src/models/Block.js");
const { default: ServiceProviderProfile } = await import(
  "../src/models/ServiceProviderProfile.js"
);
const { provisionUser, signToken } = await import("../src/services/authService.js");
const { markOnline, clearAll: clearPresence } = await import("../src/realtime/presence.js");

const app = createApp();
const BASE = "/api/blocks";

let phoneSeq = 0;
const uniquePhone = () => `+9190${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let user;
let userToken;
let creator;
let creatorToken;

const makeCreator = async () => {
  const account = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    { "verification.state": "approved", displayName: "Aria" },
    { upsert: true }
  );
  // Discovery lists only online creators.
  markOnline(account._id.toString(), `socket-${account._id}`);
  return account;
};

beforeAll(async () => {
  await connectTestDb();
  await Block.syncIndexes();
});

beforeEach(async () => {
  user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
  creator = await makeCreator();
  creatorToken = signToken({ id: creator._id, role: "service_provider" });
});

afterEach(async () => {
  clearPresence();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);
const asCreator = (req) => req.set("Authorization", `Bearer ${creatorToken}`);

describe("POST /api/blocks", () => {
  it("blocks another account", async () => {
    const res = await asUser(request(app).post(BASE)).send({
      blockedId: creator._id.toString(),
      reason: "spam",
    });

    expect(res.status).toBe(201);
    expect(res.body.blockedId).toBe(creator._id.toString());
    expect(res.body.reason).toBe("spam");
    expect(await Block.countDocuments()).toBe(1);
  });

  it("is idempotent — blocking twice keeps one row", async () => {
    await asUser(request(app).post(BASE)).send({ blockedId: creator._id.toString() });
    const second = await asUser(request(app).post(BASE)).send({
      blockedId: creator._id.toString(),
    });

    expect(second.status).toBe(200);
    expect(await Block.countDocuments()).toBe(1);
  });

  it("works in the other direction too — a creator can block a user", async () => {
    const res = await asCreator(request(app).post(BASE)).send({
      blockedId: user._id.toString(),
    });
    expect(res.status).toBe(201);
  });

  it("refuses to block yourself", async () => {
    const res = await asUser(request(app).post(BASE)).send({ blockedId: user._id.toString() });
    expect(res.status).toBe(400);
  });

  it("400s on a missing or malformed id, 404s on an unknown account", async () => {
    expect((await asUser(request(app).post(BASE)).send({})).status).toBe(400);
    expect((await asUser(request(app).post(BASE)).send({ blockedId: "nope" })).status).toBe(400);
    expect(
      (await asUser(request(app).post(BASE)).send({ blockedId: "64b7f9f9f9f9f9f9f9f9f9f9" }))
        .status
    ).toBe(404);
  });

  it("rejects an over-long reason", async () => {
    const res = await asUser(request(app).post(BASE)).send({
      blockedId: creator._id.toString(),
      reason: "x".repeat(501),
    });
    expect(res.status).toBe(400);
  });

  it("401s without a token", async () => {
    const res = await request(app).post(BASE).send({ blockedId: creator._id.toString() });
    expect(res.status).toBe(401);
  });
});

describe("GET /api/blocks", () => {
  it("lists who the caller has blocked, newest first, with a cursor", async () => {
    const a = await makeCreator();
    const b = await makeCreator();
    await asUser(request(app).post(BASE)).send({ blockedId: a._id.toString() });
    await asUser(request(app).post(BASE)).send({ blockedId: b._id.toString() });
    await asUser(request(app).post(BASE)).send({ blockedId: creator._id.toString() });

    const page1 = await asUser(request(app).get(`${BASE}?limit=2`));
    expect(page1.status).toBe(200);
    expect(page1.body.blocks).toHaveLength(2);
    expect(page1.body.blocks[0].user.name).toBe("Creator");

    const page2 = await asUser(request(app).get(`${BASE}?limit=2&cursor=${page1.body.nextCursor}`));
    expect(page2.body.blocks).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it("does not list blocks made against the caller by other people", async () => {
    await asCreator(request(app).post(BASE)).send({ blockedId: user._id.toString() });

    const res = await asUser(request(app).get(BASE));
    expect(res.body.blocks).toEqual([]);
  });
});

describe("DELETE /api/blocks/:id", () => {
  it("unblocks", async () => {
    const created = await asUser(request(app).post(BASE)).send({
      blockedId: creator._id.toString(),
    });

    const res = await asUser(request(app).delete(`${BASE}/${created.body.id}`));

    expect(res.status).toBe(204);
    expect(await Block.countDocuments()).toBe(0);
  });

  it("404s when the block belongs to someone else", async () => {
    const created = await asCreator(request(app).post(BASE)).send({
      blockedId: user._id.toString(),
    });

    const res = await asUser(request(app).delete(`${BASE}/${created.body.id}`));
    expect(res.status).toBe(404);
    expect(await Block.countDocuments()).toBe(1);
  });

  it("400s on a malformed id and 404s on an unknown one", async () => {
    expect((await asUser(request(app).delete(`${BASE}/nope`))).status).toBe(400);
    expect(
      (await asUser(request(app).delete(`${BASE}/64b7f9f9f9f9f9f9f9f9f9f9`))).status
    ).toBe(404);
  });
});

describe("blocking takes effect immediately", () => {
  it("removes the creator from discovery and then restores them on unblock", async () => {
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toHaveLength(1);

    const created = await asUser(request(app).post(BASE)).send({
      blockedId: creator._id.toString(),
    });
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toEqual([]);

    await asUser(request(app).delete(`${BASE}/${created.body.id}`));
    expect((await asUser(request(app).get("/api/creators"))).body.creators).toHaveLength(1);
  });
});
