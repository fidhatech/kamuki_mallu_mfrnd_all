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
