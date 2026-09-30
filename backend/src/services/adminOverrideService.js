import { requireCreatorUser } from "./adminInsightsService.js";
import User from "../models/User.js";
import { setCreatorPricing, serializeAdminPricing } from "./platformPricingService.js";
import {
  getOrCreateProfile,
  serializeOwnProfile,
  updateAccess,
  updateAvailability,
  updateProfile,
} from "./providerProfileService.js";

export const overrideCreatorPricing = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  await getOrCreateProfile(creatorId);
  const profile = await setCreatorPricing(creatorId, body);
  return { ...serializeOwnProfile(profile, await User.findById(creatorId)), ...serializeAdminPricing(profile) };
};

export const overrideCreatorAccess = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateAccess(creatorId, body);
};

export const overrideCreatorAvailability = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateAvailability(creatorId, body);
};

export const overrideCreatorProfile = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateProfile(creatorId, body);
};
