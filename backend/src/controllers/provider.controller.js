import {
  getOwnProfile,
  updateProfile,
  updatePricing,
  updatePricingSchedule,
  updateAccess,
  updateAvailability,
  completeOnboarding,
  submitVerification,
  getEarnings,
  setLegacyRates,
} from "../services/providerProfileService.js";
import { listSubscribers } from "../services/subscriptionService.js";
import { list as listPayoutMethods, add as addPayoutMethod } from "../services/payoutMethodService.js";
import { getPolicy, createRequest, listHistory } from "../services/payoutService.js";

export const getMe = async (req, res) => {
  res.status(200).json(await getOwnProfile(req.user.id));
};

export const patchMe = async (req, res) => {
  res.status(200).json(await updateProfile(req.user.id, req.body));
};

export const patchPricing = async (req, res) => {
  res.status(200).json(await updatePricing(req.user.id, req.body));
};

export const patchPricingSchedule = async (req, res) => {
  res.status(200).json(await updatePricingSchedule(req.user.id, req.body));
};

export const patchAccess = async (req, res) => {
  res.status(200).json(await updateAccess(req.user.id, req.body));
};

export const patchAvailability = async (req, res) => {
  res.status(200).json(await updateAvailability(req.user.id, req.body));
};

export const postCompleteOnboarding = async (req, res) => {
  res.status(200).json(await completeOnboarding(req.user.id));
};

export const postVerification = async (req, res) => {
  res.status(200).json(await submitVerification(req.user.id, req.body));
};

export const getMyEarnings = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await getEarnings(req.user.id, { cursor, limit }));
};

export const getMySubscribers = async (req, res) => {
  const { cursor, limit, sort } = req.query;
  res.status(200).json(await listSubscribers(req.user.id, { cursor, limit, sort }));
};

// Legacy alias, kept so the test-frontend keeps working against the new pricing shape.
export const setRate = async (req, res) => {
  res.status(200).json(await setLegacyRates(req.user.id, req.body));
};

export const getWithdrawalPolicy = async (req, res) => {
  res.status(200).json(await getPolicy());
};

export const getPayoutMethods = async (req, res) => {
  res.status(200).json({ methods: await listPayoutMethods(req.user.id) });
};

export const postPayoutMethod = async (req, res) => {
  // Wire contract is flattened ({ type, ...details }, per BACKEND_REQUIREMENTS.md and the
  // Flutter repository this was built against) — reconstruct the nested shape
  // payoutMethodService.add expects.
  const { type, ...details } = req.body;
  res.status(200).json(await addPayoutMethod(req.user.id, { type, details }));
};

export const postWithdrawal = async (req, res) => {
  res.status(201).json(await createRequest(req.user.id, req.body));
};

export const getWithdrawals = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listHistory(req.user.id, { cursor, limit }));
};
