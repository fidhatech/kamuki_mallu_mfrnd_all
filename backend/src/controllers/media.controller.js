import { createUploadUrl, confirmUpload, getViewUrl } from "../services/storageService.js";
import { requireObjectId } from "../utils/objectId.js";

export const requestUploadUrl = async (req, res) => {
  const { kind, mimeType, sizeBytes, width, height, durationSec } = req.body;

  const result = await createUploadUrl({
    ownerId: req.user.id,
    kind,
    mimeType,
    sizeBytes,
    width,
    height,
    durationSec,
  });

  res.status(201).json(result);
};

export const confirmMediaUpload = async (req, res) => {
  const mediaId = requireObjectId(req.params.id, "media id");
  const media = await confirmUpload(mediaId, req.user.id);

  res.status(200).json({
    mediaId: media._id.toString(),
    kind: media.kind,
    status: media.status,
    moderationState: media.moderationState,
    expiresAt: media.expiresAt ?? null,
  });
};

export const getMediaViewUrl = async (req, res) => {
  const mediaId = requireObjectId(req.params.id, "media id");
  const result = await getViewUrl(mediaId, {
    viewerId: req.user.id,
    viewerRole: req.user.role,
  });

  res.status(200).json(result);
};
