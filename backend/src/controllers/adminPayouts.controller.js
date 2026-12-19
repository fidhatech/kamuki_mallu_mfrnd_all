import {
  listAdmin,
  send,
  markManualPaid,
  reject,
  reconcile,
  getSettings,
  setProvider,
  getPolicySettings,
  setPolicy,
} from "../services/payoutService.js";
import { audit, clientIp } from "../services/auditService.js";
import { requireObjectId } from "../utils/objectId.js";
import { AppError } from "../utils/AppError.js";

export const getWithdrawalsAdmin = async (req, res) => {
  const { cursor, limit, status } = req.query;
  res.status(200).json(await listAdmin({ cursor, limit, status }));
};

export const postSendWithdrawal = async (req, res) => {
  const id = requireObjectId(req.params.id, "id");
  const result = await send(id, req.user.id);
  await audit({ action: "admin_payout_send", actorId: req.user.id, meta: { requestId: id }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const postMarkPaidWithdrawal = async (req, res) => {
  const id = requireObjectId(req.params.id, "id");
  const result = await markManualPaid(id, req.user.id);
  await audit({
    action: "admin_payout_send",
    actorId: req.user.id,
    meta: { requestId: id, manualMarkPaid: true },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postRejectWithdrawal = async (req, res) => {
  const id = requireObjectId(req.params.id, "id");
  const { reason } = req.body;
  const result = await reject(id, req.user.id, reason);
  await audit({ action: "admin_payout_reject", actorId: req.user.id, meta: { requestId: id, reason }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const postReconcileWithdrawal = async (req, res) => {
  const id = requireObjectId(req.params.id, "id");
  const result = await reconcile(id, req.user.id);
  await audit({ action: "admin_payout_reconcile", actorId: req.user.id, meta: { requestId: id }, ip: clientIp(req) });
  res.status(200).json(result);
};

export const getPayoutSettingsAdmin = async (req, res) => {
  res.status(200).json(await getSettings());
};

export const patchPayoutSettingsAdmin = async (req, res) => {
  const { provider } = req.body;
  if (!provider) throw new AppError(400, "provider is required");
  const result = await setProvider(provider, req.user.id);
  await audit({ action: "admin_payout_provider_change", actorId: req.user.id, meta: result, ip: clientIp(req) });
  res.status(200).json(result);
};

export const getPayoutPolicyAdmin = async (req, res) => {
  res.status(200).json(await getPolicySettings());
};

export const patchPayoutPolicyAdmin = async (req, res) => {
  const result = await setPolicy(req.body, req.user.id);
  await audit({ action: "admin_payout_policy_change", actorId: req.user.id, meta: req.body, ip: clientIp(req) });
  res.status(200).json(result);
};
