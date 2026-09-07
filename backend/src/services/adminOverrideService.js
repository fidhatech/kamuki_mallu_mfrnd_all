import { requireCreatorUser } from "./adminInsightsService.js";
import {
  updatePricing,
  updateAccess,
  updateAvailability,
  updateProfile,
} from "./providerProfileService.js";

export const overrideCreatorPricing = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updatePricing(creatorId, body);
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
