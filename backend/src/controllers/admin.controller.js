import BypassNumber from "../models/BypassNumber.js";
import AuthAuditLog from "../models/AuthAuditLog.js";
import User from "../models/User.js";
import { audit, clientIp } from "../services/auditService.js";
import { normalizePhone } from "../utils/phone.js";
import { AppError } from "../utils/AppError.js";
import {
  suspendCreator,
  restoreCreator,
  bulkSuspendCreators,
  bulkRestoreCreators,
  listContent,
  takedownContent,
  restoreContent,
  bulkTakedownContent,
  bulkRestoreContent,
  getPlatformStats,
  getAnalytics,
} from "../services/moderationService.js";
import {
  listCreatorsEnriched,
  getCreatorDetail,
  getLiveStatus,
  getCreatorSubscribers,
  listUsers,
  getInsights,
} from "../services/adminInsightsService.js";
import {
  overrideCreatorPricing,
  overrideCreatorAccess,
  overrideCreatorAvailability,
  overrideCreatorProfile,
} from "../services/adminOverrideService.js";
import { createContent } from "../services/contentService.js";
import {
  getPlatformPricing,
  serializePlatformPricing,
  updatePlatformPricing,
} from "../services/platformPricingService.js";
import { createUploadUrl, confirmUpload } from "../services/storageService.js";
import { requireObjectId } from "../utils/objectId.js";
import {
  listOrdersAdmin,
  getAdminPaymentSettings,
  setAdminPaymentMode,
  refundOrder,
  getCoinSettings,
  setCoinSettings,
} from "../services/topupService.js";

const ROLES = ["user", "service_provider"];

const serialize = (entry) => ({
  id: entry._id.toString(),
  phone: entry.phone,
  code: entry.code,
  role: entry.role,
  name: entry.name,
  note: entry.note ?? null,
  isActive: entry.isActive,
  expiresAt: entry.expiresAt,
  createdAt: entry.createdAt,
  updatedAt: entry.updatedAt,
});

const parseExpiry = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(400, "expiresAt must be a valid date");
  }
  return date;
};

export const listBypassNumbers = async (req, res) => {
  const entries = await BypassNumber.find().sort({ createdAt: -1 });
  res.status(200).json({
    // Surfaced so the page can explain why entries exist but nothing bypasses.
    bypassEnabled: process.env.BYPASS_ENABLED !== "false",
    bypassNumbers: entries.map(serialize),
  });
};

export const createBypassNumber = async (req, res) => {
  const { phone, code, role, name, note, isActive, expiresAt } = req.body;

  if (!phone || !code || !role || !name) {
    throw new AppError(400, "phone, code, role, and name are required");
  }
  if (!ROLES.includes(role)) {
    throw new AppError(400, `role must be one of: ${ROLES.join(", ")}`);
  }
  if (!/^\d{4,8}$/.test(String(code))) {
    throw new AppError(400, "code must be 4-8 digits");
  }

  const normalized = normalizePhone(phone);
  if (await BypassNumber.exists({ phone: normalized })) {
    throw new AppError(409, "a bypass entry already exists for this number");
  }

  const entry = await BypassNumber.create({
    phone: normalized,
    code: String(code),
    role,
    name: String(name).trim(),
    note,
    isActive: isActive !== false,
    expiresAt: parseExpiry(expiresAt),
    createdBy: req.user.id,
  });

  await audit({
    action: "bypass_created",
    actorId: req.user.id,
    phone: normalized,
    meta: { role, name: entry.name },
    ip: clientIp(req),
  });

  res.status(201).json({ bypassNumber: serialize(entry) });
};

export const updateBypassNumber = async (req, res) => {
  const { code, role, name, note, isActive, expiresAt } = req.body;
  const entry = await BypassNumber.findById(req.params.id).catch(() => null);
  if (!entry) {
    throw new AppError(404, "bypass entry not found");
  }

  // Phone is intentionally not editable — changing it silently repoints an approved reviewer
  // account at a different number. Delete and recreate instead.
  if (code !== undefined) {
    if (!/^\d{4,8}$/.test(String(code))) {
      throw new AppError(400, "code must be 4-8 digits");
    }
    entry.code = String(code);
  }
  if (role !== undefined) {
    if (!ROLES.includes(role)) {
      throw new AppError(400, `role must be one of: ${ROLES.join(", ")}`);
    }
    entry.role = role;
  }
  if (name !== undefined) entry.name = String(name).trim();
  if (note !== undefined) entry.note = note;
  if (isActive !== undefined) entry.isActive = Boolean(isActive);
  if (expiresAt !== undefined) entry.expiresAt = parseExpiry(expiresAt);

  await entry.save();

  await audit({
    action: "bypass_updated",
    actorId: req.user.id,
    phone: entry.phone,
    meta: { isActive: entry.isActive, role: entry.role },
    ip: clientIp(req),
  });

  res.status(200).json({ bypassNumber: serialize(entry) });
};

export const deleteBypassNumber = async (req, res) => {
  const entry = await BypassNumber.findByIdAndDelete(req.params.id).catch(() => null);
  if (!entry) {
    throw new AppError(404, "bypass entry not found");
  }

  await audit({
    action: "bypass_deleted",
    actorId: req.user.id,
    phone: entry.phone,
    ip: clientIp(req),
  });

  res.status(200).json({ deleted: true, id: req.params.id });
};

export const listAuditLogs = async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const filter = req.query.action ? { action: req.query.action } : {};

  const logs = await AuthAuditLog.find(filter).sort({ createdAt: -1 }).limit(limit);

  // One batched lookup, not one per row — a name reads far better than a bare ObjectId, and
  // every admin action carries an actorId (a bypass_login has none; the phone column already
  // identifies the actor there).
  const actorIds = [...new Set(logs.filter((l) => l.actorId).map((l) => l.actorId.toString()))];
  const actors = actorIds.length ? await User.find({ _id: { $in: actorIds } }) : [];
  const actorById = new Map(actors.map((u) => [u._id.toString(), u]));

  res.status(200).json({
    logs: logs.map((l) => {
      const actorIdStr = l.actorId ? l.actorId.toString() : null;
      const actor = actorIdStr ? actorById.get(actorIdStr) : undefined;
      return {
        id: l._id.toString(),
        action: l.action,
        actorId: actorIdStr,
        actorName: actor?.name ?? actor?.email ?? null,
        phone: l.phone ?? null,
        meta: l.meta ?? null,
        ip: l.ip ?? null,
        createdAt: l.createdAt,
      };
    }),
  });
};


// ── Admin moderation: reactive takedown, not a pre-publication gate ──────────

export const getUsers = async (req, res) => {
  const { cursor, limit, q, minSpend, maxSpend, sort } = req.query;
  res.status(200).json(await listUsers({ cursor, limit, q, minSpend, maxSpend, sort }));
};

export const getCreators = async (req, res) => {
  const { cursor, limit, state, q, category, language, priceField, minPrice, maxPrice, sort } =
    req.query;
  res.status(200).json(
    await listCreatorsEnriched({
      cursor,
      limit,
      state,
      q,
      category,
      language,
      priceField,
      minPrice,
      maxPrice,
      sort,
    }),
  );
};

export const getCreatorDetailHandler = async (req, res) => {
  res.status(200).json(await getCreatorDetail(req.params.id));
};

export const getCreatorLiveStatus = async (req, res) => {
  res.status(200).json(await getLiveStatus(req.params.id));
};

export const getCreatorSubscribersHandler = async (req, res) => {
  const { cursor, limit, sort } = req.query;
  res.status(200).json(await getCreatorSubscribers(req.params.id, { cursor, limit, sort }));
};

export const postSuspendCreator = async (req, res) => {
  res.status(200).json(await suspendCreator(req.user.id, req.params.id, req.body));
};

export const postRestoreCreator = async (req, res) => {
  res.status(200).json(await restoreCreator(req.user.id, req.params.id));
};

export const postBulkSuspendCreators = async (req, res) => {
  const { ids, reason } = req.body;
  const result = await bulkSuspendCreators(req.user.id, ids, { reason });
  await audit({
    action: "admin_bulk_suspend_creator",
    actorId: req.user.id,
    meta: { ids, ...result, reason },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postBulkRestoreCreators = async (req, res) => {
  const { ids } = req.body;
  const result = await bulkRestoreCreators(req.user.id, ids);
  await audit({
    action: "admin_bulk_restore_creator",
    actorId: req.user.id,
    meta: { ids, ...result },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const getContent = async (req, res) => {
  const { cursor, limit, state, q, visibility, creatorId } = req.query;
  res.status(200).json(await listContent({ cursor, limit, state, q, visibility, creatorId }));
};

/**
 * Presign a content upload attributed to the CREATOR, not the admin — `createContent` below
 * checks the media's owner matches the post's creator, so an admin-owned upload could never
 * be attached to someone else's post. This is the same presign `storageService` gives a
 * creator's own console; only `ownerId` differs.
 */
export const postAdminCreatorMediaUploadUrl = async (req, res) => {
  const creatorId = requireObjectId(req.params.id, "creator id");
  const { kind, mimeType, sizeBytes, width, height, durationSec } = req.body;
  const result = await createUploadUrl({
    ownerId: creatorId,
    kind,
    mimeType,
    sizeBytes,
    width,
    height,
    durationSec,
  });
  res.status(201).json(result);
};

export const postAdminCreatorMediaConfirm = async (req, res) => {
  const creatorId = requireObjectId(req.params.id, "creator id");
  const mediaId = requireObjectId(req.params.mediaId, "media id");
  const media = await confirmUpload(mediaId, creatorId);
  res.status(200).json({
    mediaId: media._id.toString(),
    kind: media.kind,
    status: media.status,
    moderationState: media.moderationState,
    expiresAt: media.expiresAt ?? null,
  });
};

/** An admin publishing on a creator's behalf — same rules as the creator's own console. */
export const postAdminCreateContent = async (req, res) => {
  const creatorId = requireObjectId(req.params.id, "creator id");
  const content = await createContent(creatorId, req.body);
  await audit({
    action: "admin_create_content_for_creator",
    actorId: req.user.id,
    meta: { creatorId, contentId: content.id },
    ip: clientIp(req),
  });
  res.status(201).json(content);
};

export const postTakedownContent = async (req, res) => {
  res.status(200).json(await takedownContent(req.params.id, req.body));
};

export const postRestoreContent = async (req, res) => {
  res.status(200).json(await restoreContent(req.params.id));
};

export const postBulkTakedownContent = async (req, res) => {
  const { ids, reason } = req.body;
  const result = await bulkTakedownContent(ids, { reason });
  await audit({
    action: "admin_bulk_takedown_content",
    actorId: req.user.id,
    meta: { ids, ...result, reason },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postBulkRestoreContent = async (req, res) => {
  const { ids } = req.body;
  const result = await bulkRestoreContent(ids);
  await audit({
    action: "admin_bulk_restore_content",
    actorId: req.user.id,
    meta: { ids, ...result },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const getStats = async (req, res) => {
  res.status(200).json(await getPlatformStats());
};

export const getAnalyticsHandler = async (req, res) => {
  res.status(200).json(await getAnalytics({ range: req.query.range }));
};

export const getInsightsHandler = async (req, res) => {
  res.status(200).json(await getInsights());
};

const auditOverride = (req, section) =>
  audit({
    action: "admin_override_creator",
    actorId: req.user.id,
    meta: { creatorId: req.params.id, section, fields: Object.keys(req.body), values: req.body },
    ip: clientIp(req),
  });

export const getPlatformPricingHandler = async (req, res) => {
  res.status(200).json(serializePlatformPricing(await getPlatformPricing()));
};

export const patchPlatformPricing = async (req, res) => {
  const pricing = await updatePlatformPricing(req.body, req.user.id);
  await audit({
    action: "admin_update_platform_pricing",
    actorId: req.user.id,
    meta: { values: req.body },
    ip: clientIp(req),
  });
  res.status(200).json(pricing);
};

export const patchCreatorPricing = async (req, res) => {
  const profile = await overrideCreatorPricing(req.params.id, req.body);
  await auditOverride(req, "pricing");
  res.status(200).json(profile);
};

export const patchCreatorAccess = async (req, res) => {
  const profile = await overrideCreatorAccess(req.params.id, req.body);
  await auditOverride(req, "access");
  res.status(200).json(profile);
};

export const patchCreatorAvailability = async (req, res) => {
  const profile = await overrideCreatorAvailability(req.params.id, req.body);
  await auditOverride(req, "availability");
  res.status(200).json(profile);
};

export const patchCreatorProfile = async (req, res) => {
  const profile = await overrideCreatorProfile(req.params.id, req.body);
  await auditOverride(req, "profile");
  res.status(200).json(profile);
};

// ── Payments (top-ups) ───────────────────────────────────────────────

export const getTopupOrdersAdmin = async (req, res) => {
  const { cursor, limit, status } = req.query;
  res.status(200).json(await listOrdersAdmin({ cursor, limit, status }));
};

export const getPaymentSettings = async (req, res) => {
  res.status(200).json(await getAdminPaymentSettings());
};

export const patchPaymentSettings = async (req, res) => {
  const { mode } = req.body;
  if (!mode) throw new AppError(400, "mode is required");

  const result = await setAdminPaymentMode(mode, req.user.id);
  await audit({
    action: "admin_razorpay_mode_change",
    actorId: req.user.id,
    meta: { provider: result.provider, mode: result.mode },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const getCoinSettingsAdmin = async (req, res) => {
  res.status(200).json(await getCoinSettings());
};

export const patchCoinSettingsAdmin = async (req, res) => {
  const result = await setCoinSettings(req.body, req.user.id);
  await audit({
    action: "admin_coin_settings_change",
    actorId: req.user.id,
    meta: {
      purchaseRate: result.purchaseRate,
      packages: result.packages.map(({ id, credits, amountMinor, customPrice }) => ({ id, credits, amountMinor, customPrice })),
    },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postRefundTopupOrder = async (req, res) => {
  const orderId = requireObjectId(req.params.id, "id");
  const order = await refundOrder(orderId, req.user.id);
  await audit({
    action: "admin_topup_refund",
    actorId: req.user.id,
    meta: { orderId, userId: order.userId, credits: order.credits, refundId: order.refundId },
    ip: clientIp(req),
  });
  res.status(200).json(order);
};
