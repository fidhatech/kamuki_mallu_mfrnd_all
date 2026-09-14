import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// S3 mocked at the module boundary — no test reaches AWS.
const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}?sig=abc`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}?sig=def`);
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
const { default: Media } = await import("../src/models/Media.js");
const { provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/media";

let userToken;
let userId;
let otherToken;

let phoneSeq = 0;
const uniquePhone = () => `+9197${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(async () => {
  getSignedUploadUrl.mockClear();
  getSignedDownloadUrl.mockClear();
  objectExists.mockClear();
  objectExists.mockResolvedValue(true);
  isConfigured.mockReturnValue(true);

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userId = user._id.toString();
  userToken = signToken({ id: user._id, role: "user" });

  const other = await provisionUser({ phone: uniquePhone(), name: "O", role: "user" });
  otherToken = signToken({ id: other._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const auth = (req, token = userToken) => req.set("Authorization", `Bearer ${token}`);

const presign = (body = {}, token = userToken) =>
  auth(request(app).post(`${BASE}/upload-url`), token).send({
    kind: "content",
    mimeType: "image/png",
    sizeBytes: 2048,
    ...body,
  });

describe("POST /api/media/upload-url", () => {
  it("returns a presigned PUT and the media id", async () => {
    const res = await presign();

    expect(res.status).toBe(201);
    expect(res.body.uploadUrl).toContain("https://s3.test/upload/");
    expect(res.body.mediaId).toBeDefined();
    expect(res.body.headers["Content-Type"]).toBe("image/png");

    const media = await Media.findById(res.body.mediaId);
    expect(media.status).toBe("pending");
    expect(media.ownerId.toString()).toBe(userId);
  });

  it("401s without a token", async () => {
    const res = await request(app).post(`${BASE}/upload-url`).send({
      kind: "content",
      mimeType: "image/png",
      sizeBytes: 10,
    });
    expect(res.status).toBe(401);
  });

  it("400s on a disallowed mime type for the kind", async () => {
    const res = await presign({ kind: "profile_photo", mimeType: "video/mp4" });
    expect(res.status).toBe(400);
  });

  it("413s on an oversized upload", async () => {
    const res = await presign({ mimeType: "image/png", sizeBytes: 50 * 1024 * 1024 });
    expect(res.status).toBe(413);
  });

  it("400s on a missing kind", async () => {
    const res = await auth(request(app).post(`${BASE}/upload-url`)).send({
      mimeType: "image/png",
      sizeBytes: 10,
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /api/media/:id/confirm", () => {
  it("flips the row to uploaded", async () => {
    const { body } = await presign();

    const res = await auth(request(app).post(`${BASE}/${body.mediaId}/confirm`)).send();

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("uploaded");
    expect((await Media.findById(body.mediaId)).status).toBe("uploaded");
  });

  it("403s for a different user", async () => {
    const { body } = await presign();
    const res = await auth(
      request(app).post(`${BASE}/${body.mediaId}/confirm`),
      otherToken
    ).send();
    expect(res.status).toBe(403);
  });

  it("400s when the object never landed in S3", async () => {
    const { body } = await presign();
    objectExists.mockResolvedValue(false);
    const res = await auth(request(app).post(`${BASE}/${body.mediaId}/confirm`)).send();
    expect(res.status).toBe(400);
  });

  it("404s on an unknown id", async () => {
    const res = await auth(
      request(app).post(`${BASE}/64b7f9f9f9f9f9f9f9f9f9f9/confirm`)
    ).send();
    expect(res.status).toBe(404);
  });

  it("400s on a malformed id rather than 500", async () => {
    const res = await auth(request(app).post(`${BASE}/not-an-id/confirm`)).send();
    expect(res.status).toBe(400);
  });
});

describe("GET /api/media/:id/view-url", () => {
  const uploadedContent = async (overrides = {}) => {
    const { body } = await presign(overrides);
    await auth(request(app).post(`${BASE}/${body.mediaId}/confirm`)).send();
    return body.mediaId;
  };

  it("returns a presigned GET for the owner", async () => {
    const mediaId = await uploadedContent();
    const res = await auth(request(app).get(`${BASE}/${mediaId}/view-url`));

    expect(res.status).toBe(200);
    expect(res.body.url).toContain("https://s3.test/view/");
    expect(res.body.expiresIn).toBeGreaterThan(0);
  });

  it("403s for a viewer with no entitlement", async () => {
    const mediaId = await uploadedContent();
    const res = await auth(request(app).get(`${BASE}/${mediaId}/view-url`), otherToken);
    expect(res.status).toBe(403);
    expect(res.body.url).toBeUndefined();
  });

  it("404s once the media has expired", async () => {
    const mediaId = await uploadedContent({ kind: "chat_attachment" });
    await Media.findByIdAndUpdate(mediaId, { expiresAt: new Date(Date.now() - 1000) });

    const res = await auth(request(app).get(`${BASE}/${mediaId}/view-url`));
    expect(res.status).toBe(404);
    expect(getSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("404s on an unconfirmed upload", async () => {
    const { body } = await presign();
    const res = await auth(request(app).get(`${BASE}/${body.mediaId}/view-url`));
    expect(res.status).toBe(404);
  });
});
