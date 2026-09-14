import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

// S3 is mocked at the module boundary — exactly as msg91 is. No test ever reaches AWS.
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

const { createUploadUrl, confirmUpload, getViewUrl } = await import(
  "../src/services/storageService.js"
);
const { default: Media } = await import("../src/models/Media.js");
const { provisionUser } = await import("../src/services/authService.js");
const { AppError } = await import("../src/utils/AppError.js");

let phoneSeq = 0;
const uniquePhone = () => `+9198${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const makeUser = async (role = "user") =>
  provisionUser({ phone: uniquePhone(), name: role, role });

beforeAll(async () => {
  await connectTestDb();
});

beforeEach(() => {
  getSignedUploadUrl.mockClear();
  getSignedDownloadUrl.mockClear();
  objectExists.mockClear();
  objectExists.mockResolvedValue(true);
  isConfigured.mockReturnValue(true);
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

describe("createUploadUrl", () => {
  it("issues a presigned PUT and creates a pending Media row", async () => {
    const owner = await makeUser();

    const result = await createUploadUrl({
      ownerId: owner._id,
      kind: "profile_photo",
      mimeType: "image/jpeg",
      sizeBytes: 1024,
    });

    expect(result.uploadUrl).toContain("https://s3.test/upload/");
    expect(result.mediaId).toBeDefined();

    const media = await Media.findById(result.mediaId);
    expect(media.status).toBe("pending");
    expect(media.ownerId.toString()).toBe(owner._id.toString());
    expect(media.kind).toBe("profile_photo");
    expect(media.s3Key).toBe(result.s3Key);
    expect(getSignedUploadUrl).toHaveBeenCalledTimes(1);
  });

  it("namespaces the key by kind prefix and owner", async () => {
    const owner = await makeUser();
    const { s3Key } = await createUploadUrl({
      ownerId: owner._id,
      kind: "content",
      mimeType: "video/mp4",
      sizeBytes: 5000,
    });
    expect(s3Key.startsWith(`content/${owner._id.toString()}/`)).toBe(true);
    expect(s3Key.endsWith(".mp4")).toBe(true);
  });

  it("puts chat attachments under the chat/ prefix the S3 lifecycle rule targets", async () => {
    const owner = await makeUser();
    const { s3Key } = await createUploadUrl({
      ownerId: owner._id,
      kind: "chat_attachment",
      mimeType: "image/png",
      sizeBytes: 5000,
    });
    expect(s3Key.startsWith("chat/")).toBe(true);
  });

  it("sets expiresAt ~24h ahead for chat attachments only", async () => {
    const owner = await makeUser();

    const chat = await createUploadUrl({
      ownerId: owner._id,
      kind: "chat_attachment",
      mimeType: "image/png",
      sizeBytes: 5000,
    });
    const content = await createUploadUrl({
      ownerId: owner._id,
      kind: "content",
      mimeType: "image/png",
      sizeBytes: 5000,
    });

    const chatMedia = await Media.findById(chat.mediaId);
    const contentMedia = await Media.findById(content.mediaId);

    expect(contentMedia.expiresAt).toBeFalsy();
    const hoursAhead = (chatMedia.expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hoursAhead).toBeGreaterThan(23.9);
    expect(hoursAhead).toBeLessThan(24.1);
  });

  it("clears every kind on upload, and marks chat attachments as needing no review at all", async () => {
    const owner = await makeUser();
    const chat = await createUploadUrl({
      ownerId: owner._id,
      kind: "chat_attachment",
      mimeType: "image/png",
      sizeBytes: 10,
    });
    const photo = await createUploadUrl({
      ownerId: owner._id,
      kind: "profile_photo",
      mimeType: "image/png",
      sizeBytes: 10,
    });

    expect((await Media.findById(chat.mediaId)).moderationState).toBe("not_required");
    // Default-allow: a photo is visible the moment it lands. Moderation is reactive.
    expect((await Media.findById(photo.mediaId)).moderationState).toBe("approved");
  });

  it("rejects an unknown kind", async () => {
    const owner = await makeUser();
    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "nonsense",
        mimeType: "image/png",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a mime type that is not on the kind's allowlist", async () => {
    const owner = await makeUser();
    // A video is fine as content but never as a profile photo.
    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "profile_photo",
        mimeType: "video/mp4",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "voice_sample",
        mimeType: "image/png",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a missing or non-positive sizeBytes", async () => {
    const owner = await makeUser();
    for (const sizeBytes of [undefined, 0, -1, 1.5, "big"]) {
      await expect(
        createUploadUrl({
          ownerId: owner._id,
          kind: "content",
          mimeType: "image/png",
          sizeBytes,
        })
      ).rejects.toMatchObject({ status: 400 });
    }
  });

  it("rejects an oversized upload with 413, using the per-media-type cap", async () => {
    const owner = await makeUser();

    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "content",
        mimeType: "image/png",
        sizeBytes: 10 * 1024 * 1024 + 1,
      })
    ).rejects.toMatchObject({ status: 413 });

    // The same byte count is fine for a video, which has a larger cap.
    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "content",
        mimeType: "video/mp4",
        sizeBytes: 10 * 1024 * 1024 + 1,
      })
    ).resolves.toBeDefined();

    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "content",
        mimeType: "video/mp4",
        sizeBytes: 100 * 1024 * 1024 + 1,
      })
    ).rejects.toMatchObject({ status: 413 });
  });

  it("never issues a presigned URL for a rejected request", async () => {
    const owner = await makeUser();
    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "profile_photo",
        mimeType: "application/zip",
        sizeBytes: 10,
      })
    ).rejects.toBeInstanceOf(AppError);
    expect(getSignedUploadUrl).not.toHaveBeenCalled();
    expect(await Media.countDocuments()).toBe(0);
  });

  it("fails with 503 when S3 is not configured", async () => {
    isConfigured.mockReturnValue(false);
    const owner = await makeUser();
    await expect(
      createUploadUrl({
        ownerId: owner._id,
        kind: "content",
        mimeType: "image/png",
        sizeBytes: 10,
      })
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe("confirmUpload", () => {
  const presign = async (owner, overrides = {}) =>
    createUploadUrl({
      ownerId: owner._id,
      kind: "content",
      mimeType: "image/png",
      sizeBytes: 1000,
      ...overrides,
    });

  it("flips a pending row to uploaded once the object exists in S3", async () => {
    const owner = await makeUser();
    const { mediaId } = await presign(owner);

    const media = await confirmUpload(mediaId, owner._id);

    expect(media.status).toBe("uploaded");
    expect(objectExists).toHaveBeenCalledTimes(1);
  });

  it("leaves the row pending when the object is not in S3", async () => {
    const owner = await makeUser();
    const { mediaId } = await presign(owner);
    objectExists.mockResolvedValue(false);

    await expect(confirmUpload(mediaId, owner._id)).rejects.toMatchObject({ status: 400 });
    expect((await Media.findById(mediaId)).status).toBe("pending");
  });

  it("is idempotent — confirming twice is a no-op", async () => {
    const owner = await makeUser();
    const { mediaId } = await presign(owner);

    await confirmUpload(mediaId, owner._id);
    const second = await confirmUpload(mediaId, owner._id);

    expect(second.status).toBe("uploaded");
    expect(objectExists).toHaveBeenCalledTimes(1);
  });

  it("refuses to confirm another user's upload", async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const { mediaId } = await presign(owner);

    await expect(confirmUpload(mediaId, stranger._id)).rejects.toMatchObject({ status: 403 });
  });

  it("404s on an unknown media id", async () => {
    const owner = await makeUser();
    await expect(confirmUpload("64b7f9f9f9f9f9f9f9f9f9f9", owner._id)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("getViewUrl", () => {
  const uploaded = async (owner, overrides = {}) => {
    const { mediaId } = await createUploadUrl({
      ownerId: owner._id,
      kind: "content",
      mimeType: "image/png",
      sizeBytes: 1000,
      ...overrides,
    });
    await confirmUpload(mediaId, owner._id);
    return mediaId;
  };

  it("returns a short-lived presigned GET for the owner", async () => {
    const owner = await makeUser();
    const mediaId = await uploaded(owner);

    const result = await getViewUrl(mediaId, { viewerId: owner._id });

    expect(result.url).toContain("https://s3.test/view/");
    expect(result.expiresIn).toBeGreaterThan(0);
    expect(getSignedDownloadUrl).toHaveBeenCalledTimes(1);
  });

  it("404s when the media has not been confirmed", async () => {
    const owner = await makeUser();
    const { mediaId } = await createUploadUrl({
      ownerId: owner._id,
      kind: "content",
      mimeType: "image/png",
      sizeBytes: 1000,
    });

    await expect(getViewUrl(mediaId, { viewerId: owner._id })).rejects.toMatchObject({
      status: 404,
    });
    expect(getSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("404s on expired media even if the S3 object still exists", async () => {
    const owner = await makeUser();
    const mediaId = await uploaded(owner, { kind: "chat_attachment" });
    await Media.findByIdAndUpdate(mediaId, { expiresAt: new Date(Date.now() - 1000) });

    await expect(getViewUrl(mediaId, { viewerId: owner._id })).rejects.toMatchObject({
      status: 404,
    });
    expect(getSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("404s on soft-deleted media", async () => {
    const owner = await makeUser();
    const mediaId = await uploaded(owner);
    await Media.findByIdAndUpdate(mediaId, { deletedAt: new Date() });

    await expect(getViewUrl(mediaId, { viewerId: owner._id })).rejects.toMatchObject({
      status: 404,
    });
  });

  it("lets any signed-in viewer see a profile photo straight away", async () => {
    const owner = await makeUser("service_provider");
    const viewer = await makeUser();
    const mediaId = await uploaded(owner, { kind: "profile_photo", mimeType: "image/jpeg" });

    await expect(getViewUrl(mediaId, { viewerId: viewer._id })).resolves.toMatchObject({
      url: expect.stringContaining("https://s3.test/view/"),
    });
  });

  it("hides a photo an admin has taken down, but still shows it to its owner", async () => {
    const owner = await makeUser("service_provider");
    const viewer = await makeUser();
    const mediaId = await uploaded(owner, { kind: "profile_photo", mimeType: "image/jpeg" });
    // What a suspension does to a creator's media.
    await Media.findByIdAndUpdate(mediaId, { moderationState: "rejected" });

    await expect(getViewUrl(mediaId, { viewerId: viewer._id })).rejects.toMatchObject({
      status: 403,
    });
    await expect(getViewUrl(mediaId, { viewerId: owner._id })).resolves.toBeDefined();
  });

  it("keeps a voice sample private to its owner and admins", async () => {
    const owner = await makeUser("service_provider");
    const viewer = await makeUser();
    const mediaId = await uploaded(owner, { kind: "voice_sample", mimeType: "audio/mpeg" });

    await expect(getViewUrl(mediaId, { viewerId: viewer._id })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      getViewUrl(mediaId, { viewerId: viewer._id, viewerRole: "admin" })
    ).resolves.toBeDefined();
  });
});
