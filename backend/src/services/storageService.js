import { randomUUID } from "node:crypto";
import Media from "../models/Media.js";
import { AppError } from "../utils/AppError.js";
import {
  isConfigured,
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
} from "./storage/providers/s3.js";

// Bytes never transit Node. The client PUTs straight to S3 and GETs straight from S3; this
// service only mints short-lived URLs and owns the Media row's lifecycle.

const IMAGE_MIMES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
};
const VIDEO_MIMES = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};
const AUDIO_MIMES = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/webm": "weba",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
};

// Per-kind allowlists. `prefix` is load-bearing for chat: the S3 lifecycle rule in
// infra/s3/lifecycle.json expires the `chat/` prefix, so chat attachments must live there.
const KINDS = {
  profile_photo: { prefix: "profile", mimes: IMAGE_MIMES, moderation: "approved" },
  cover_photo: { prefix: "cover", mimes: IMAGE_MIMES, moderation: "approved" },
  content: { prefix: "content", mimes: { ...IMAGE_MIMES, ...VIDEO_MIMES }, moderation: "approved" },
  chat_attachment: {
    prefix: "chat",
    mimes: { ...IMAGE_MIMES, ...VIDEO_MIMES },
    moderation: "not_required",
    ephemeral: true,
  },
  voice_sample: { prefix: "voice", mimes: AUDIO_MIMES, moderation: "approved" },
};

const num = (envVar, fallback) => Number(process.env[envVar]) || fallback;

const maxBytesFor = (mimeType) => {
  if (mimeType.startsWith("video/")) return num("MAX_UPLOAD_BYTES_VIDEO", 104_857_600);
  if (mimeType.startsWith("audio/")) return num("MAX_UPLOAD_BYTES_AUDIO", 10_485_760);
  return num("MAX_UPLOAD_BYTES_IMAGE", 10_485_760);
};

export const listKinds = () => Object.keys(KINDS);

/**
 * Validate the request, mint a presigned PUT, and record a `pending` Media row.
 * Nothing is written and no URL is issued unless every check passes.
 */
export const createUploadUrl = async ({
  ownerId,
  kind,
  mimeType,
  sizeBytes,
  width,
  height,
  durationSec,
}) => {
  const config = KINDS[kind];
  if (!config) {
    throw new AppError(400, `kind must be one of: ${listKinds().join(", ")}`);
  }

  const extension = config.mimes[mimeType];
  if (!extension) {
    throw new AppError(
      400,
      `mimeType ${mimeType} is not allowed for ${kind} (allowed: ${Object.keys(config.mimes).join(", ")})`
    );
  }

  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new AppError(400, "sizeBytes must be a positive integer");
  }

  const maxBytes = maxBytesFor(mimeType);
  if (sizeBytes > maxBytes) {
    throw new AppError(413, `upload exceeds the ${maxBytes} byte limit for this media type`);
  }

  if (!isConfigured()) {
    throw new AppError(503, "media storage is not configured on this server");
  }

  const s3Key = `${config.prefix}/${ownerId.toString()}/${Date.now()}-${randomUUID()}.${extension}`;

  const expiresIn = num("S3_PRESIGN_UPLOAD_EXPIRY_SECONDS", 900);
  const uploadUrl = await getSignedUploadUrl({ key: s3Key, mimeType, expiresIn });

  const media = await Media.create({
    ownerId,
    kind,
    s3Key,
    mimeType,
    sizeBytes,
    width,
    height,
    durationSec,
    status: "pending",
    moderationState: config.moderation,
    expiresAt: config.ephemeral
      ? new Date(Date.now() + num("CHAT_MEDIA_TTL_HOURS", 24) * 3_600_000)
      : undefined,
  });

  return {
    mediaId: media._id.toString(),
    uploadUrl,
    s3Key,
    expiresIn,
    // The client must PUT with exactly this header or the signature will not match.
    headers: { "Content-Type": mimeType },
  };
};

/** Confirm the client's PUT actually landed. Idempotent; leaves the row pending on failure. */
export const confirmUpload = async (mediaId, ownerId) => {
  const media = await Media.findById(mediaId);
  if (!media || media.deletedAt) throw new AppError(404, "media not found");
  if (media.ownerId.toString() !== ownerId.toString()) {
    throw new AppError(403, "not the owner of this media");
  }
  if (media.status === "uploaded") return media;

  const exists = await objectExists(media.s3Key);
  if (!exists) {
    // Deliberately left `pending` rather than `failed`: the client can retry the same
    // presigned URL until it expires, and the sweeper cleans up whatever never arrives.
    throw new AppError(400, "upload has not been completed");
  }

  media.status = "uploaded";
  await media.save();
  return media;
};

// Who may see a given object. Kinds gain viewers as later phases land — content
// entitlement and chat participation are wired into `extraCheck` by their own services.
const assertCanView = (media, { viewerId, viewerRole }) => {
  const owner = media.ownerId.toString() === viewerId?.toString();
  if (owner || viewerRole === "admin") return;

  switch (media.kind) {
    case "profile_photo":
    case "cover_photo":
      // Public identity, visible on upload. An admin takedown flips the row to `rejected`,
      // which is what hides it again.
      if (media.moderationState === "approved") return;
      break;
    default:
      break;
  }

  throw new AppError(403, "not entitled to view this media");
};

/**
 * Short-lived presigned GET. Refuses expired media before touching S3, so the app stops
 * serving chat attachments at exactly 24h no matter when the lifecycle rule sweeps.
 *
 * `extraCheck` lets a caller that already knows the viewer is entitled (a content unlock,
 * a chat thread membership) authorise a kind this service cannot judge on its own.
 */
export const getViewUrl = async (mediaId, { viewerId, viewerRole, extraCheck } = {}) => {
  const media = await Media.findById(mediaId);
  if (!media || media.deletedAt) throw new AppError(404, "media not found");
  if (media.status !== "uploaded") throw new AppError(404, "media not found");
  if (media.expiresAt && media.expiresAt.getTime() <= Date.now()) {
    throw new AppError(404, "media has expired");
  }

  if (typeof extraCheck === "function") {
    const entitled = await extraCheck(media);
    if (!entitled) assertCanView(media, { viewerId, viewerRole });
  } else {
    assertCanView(media, { viewerId, viewerRole });
  }

  if (!isConfigured()) {
    throw new AppError(503, "media storage is not configured on this server");
  }

  const expiresIn = num("S3_PRESIGN_VIEW_EXPIRY_SECONDS", 900);
  const url = await getSignedDownloadUrl({ key: media.s3Key, expiresIn });

  return {
    url,
    expiresIn,
    mediaId: media._id.toString(),
    kind: media.kind,
    mimeType: media.mimeType,
    width: media.width ?? null,
    height: media.height ?? null,
    durationSec: media.durationSec ?? null,
    expiresAt: media.expiresAt ?? null,
  };
};

/** Fetch an uploaded, non-expired, moderation-cleared media row or throw. */
export const requireUsableMedia = async (mediaId, ownerId, kind) => {
  const media = await Media.findById(mediaId);
  if (!media || media.deletedAt) throw new AppError(404, "media not found");
  if (ownerId && media.ownerId.toString() !== ownerId.toString()) {
    throw new AppError(403, "not the owner of this media");
  }
  if (kind && media.kind !== kind) {
    throw new AppError(400, `media ${mediaId} is not a ${kind}`);
  }
  if (media.status !== "uploaded") throw new AppError(400, "media upload is not confirmed");
  return media;
};
