import Block from "../models/Block.js";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { requireObjectId } from "../utils/objectId.js";

const serialize = (block, other, profile) => ({
  id: block._id.toString(),
  blockedId: block.blockedId.toString(),
  user: other
    ? {
        id: other._id.toString(),
        name: other.name,
        displayName: profile?.displayName ?? other.name,
        role: other.role,
      }
    : null,
  reason: block.reason ?? null,
  createdAt: block.createdAt,
});

const withUser = async (block) => {
  const [other, profile] = await Promise.all([
    User.findById(block.blockedId),
    ServiceProviderProfile.findOne({ userId: block.blockedId }),
  ]);
  return serialize(block, other, profile);
};

export const createBlock = async (blockerId, { blockedId, reason }) => {
  if (!blockedId) throw new AppError(400, "blockedId is required");
  requireObjectId(blockedId, "blockedId");
  if (String(blockerId) === String(blockedId)) {
    throw new AppError(400, "you cannot block yourself");
  }
  if (reason !== undefined && (typeof reason !== "string" || reason.length > 500)) {
    throw new AppError(400, "reason must be a string of at most 500 characters");
  }

  const target = await User.findById(blockedId);
  if (!target || target.role === "admin") throw new AppError(404, "account not found");

  const existing = await Block.findOne({ blockerId, blockedId });
  // Idempotent: blocking someone already blocked is a client retry, not an error — the
  // user's intent ("I don't want to hear from them") is already satisfied.
  if (existing) return { created: false, block: await withUser(existing) };

  const block = await Block.create({ blockerId, blockedId, reason });
  return { created: true, block: await withUser(block) };
};

export const listBlocks = async (blockerId, { cursor, limit } = {}) => {
  const page = await paginate(Block, { blockerId }, { cursor, limit: parseLimit(limit) });

  const ids = page.rows.map((b) => b.blockedId);
  const [users, profiles] = await Promise.all([
    User.find({ _id: { $in: ids } }),
    ServiceProviderProfile.find({ userId: { $in: ids } }),
  ]);
  const userById = new Map(users.map((u) => [u._id.toString(), u]));
  const profileByUserId = new Map(profiles.map((p) => [p.userId.toString(), p]));

  return {
    blocks: page.rows.map((block) =>
      serialize(
        block,
        userById.get(block.blockedId.toString()),
        profileByUserId.get(block.blockedId.toString())
      )
    ),
    nextCursor: page.nextCursor,
  };
};

export const removeBlock = async (blockerId, blockId) => {
  requireObjectId(blockId, "block id");
  const result = await Block.deleteOne({ _id: blockId, blockerId });
  // 404 rather than 403 for someone else's block: its existence is not their business.
  if (result.deletedCount === 0) throw new AppError(404, "block not found");
};
