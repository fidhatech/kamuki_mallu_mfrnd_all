import { listCreators, getCreatorProfile } from "../services/discoveryService.js";
import { listCreatorContent } from "../services/contentService.js";
import { requireObjectId } from "../utils/objectId.js";

export const getCreators = async (req, res) => {
  res.status(200).json(await listCreators(req.user.id, req.query, req.user.role));
};

export const getCreator = async (req, res) => {
  res.status(200).json(await getCreatorProfile(req.params.id, req.user.id, req.user.role));
};

export const getCreatorContent = async (req, res) => {
  const creatorId = requireObjectId(req.params.id, "creator id");
  const { cursor, limit } = req.query;
  res.status(200).json(
    await listCreatorContent(creatorId, { viewerId: req.user.id, cursor, limit })
  );
};
