import { audit, clientIp } from "../services/auditService.js";
import {
  createGrant,
  deductCoins,
  getBonusSettings,
  listGrants,
  previewGrant,
  resumeGrant,
  updateBonusSettings,
} from "../services/bonusService.js";

export const getBonusSettingsHandler = async (req, res) => {
  res.status(200).json(await getBonusSettings());
};

export const patchBonusSettingsHandler = async (req, res) => {
  const settings = await updateBonusSettings(req.body, req.user.id);
  await audit({ action: "admin_bonus_settings_change", actorId: req.user.id, meta: settings, ip: clientIp(req) });
  res.status(200).json(settings);
};

export const postPreviewGrant = async (req, res) => {
  res.status(200).json(await previewGrant(req.body));
};

export const postGrant = async (req, res) => {
  const { grant, background } = await createGrant(req.body, req.user.id);
  await audit({
    action: "admin_coin_grant",
    actorId: req.user.id,
    meta: { grantId: grant.id, amount: grant.amount, target: grant.target, recipients: grant.recipients },
    ip: clientIp(req),
  });
  // A whole role or segment keeps running after the response; 202 says so.
  res.status(background ? 202 : 201).json(grant);
};

export const postResumeGrant = async (req, res) => {
  res.status(202).json(await resumeGrant(req.params.id));
};

export const postDeduct = async (req, res) => {
  const grant = await deductCoins(req.body, req.user.id);
  await audit({
    action: "admin_coin_deduct",
    actorId: req.user.id,
    meta: { grantId: grant.id, userId: req.body.userId, amount: grant.amount, reason: grant.message },
    ip: clientIp(req),
  });
  res.status(201).json(grant);
};

export const getGrants = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listGrants({ cursor, limit }));
};
