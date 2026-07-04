import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { AppError } from "../utils/AppError.js";

export const setRate = async (req, res) => {
  const { ratePerMinute } = req.body;

  if (typeof ratePerMinute !== "number" || !Number.isFinite(ratePerMinute) || ratePerMinute < 0) {
    throw new AppError(400, "ratePerMinute must be a non-negative number");
  }

  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId: req.user.id },
    { ratePerMinute, updatedAt: new Date() },
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true }
  );

  res.status(200).json({ ratePerMinute: profile.ratePerMinute });
};
