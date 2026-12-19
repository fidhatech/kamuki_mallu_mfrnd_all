import {
  createContent,
  getContentForViewer,
  updateContent,
  deleteContent,
  unlockContent,
  getFeed,
} from "../services/contentService.js";

export const postContent = async (req, res) => {
  res.status(201).json(await createContent(req.user.id, req.body));
};

export const getOneContent = async (req, res) => {
  res.status(200).json(
    await getContentForViewer(req.params.id, {
      viewerId: req.user.id,
      viewerRole: req.user.role,
    })
  );
};

export const patchContent = async (req, res) => {
  res.status(200).json(await updateContent(req.user.id, req.params.id, req.body));
};

export const removeContent = async (req, res) => {
  await deleteContent(req.user.id, req.params.id);
  res.status(204).send();
};

export const postUnlock = async (req, res) => {
  const { alreadyUnlocked, content } = await unlockContent(req.user.id, req.params.id);
  // 200 rather than 201 when nothing was bought, so a retrying client can tell the
  // difference between "paid just now" and "already owned".
  res.status(alreadyUnlocked ? 200 : 201).json(content);
};

export const getContentFeed = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await getFeed(req.user.id, { cursor, limit }));
};
