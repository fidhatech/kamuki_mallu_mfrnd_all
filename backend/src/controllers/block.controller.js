import { createBlock, listBlocks, removeBlock } from "../services/blockService.js";

export const postBlock = async (req, res) => {
  const { created, block } = await createBlock(req.user.id, req.body);
  // 200 when the block already existed, so a retrying client can tell them apart.
  res.status(created ? 201 : 200).json(block);
};

export const getBlocks = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listBlocks(req.user.id, { cursor, limit }));
};

export const deleteBlock = async (req, res) => {
  await removeBlock(req.user.id, req.params.id);
  res.status(204).send();
};
