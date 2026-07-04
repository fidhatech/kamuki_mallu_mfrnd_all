import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { AppError } from "../utils/AppError.js";

const isValidRate = (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0;

export const setRate = async (req, res) => {
  const { ratePerMinuteAudio, ratePerMinuteVideo } = req.body;

  const update = { updatedAt: new Date() };

  if (ratePerMinuteAudio !== undefined) {
    if (!isValidRate(ratePerMinuteAudio)) {
      throw new AppError(400, "ratePerMinuteAudio must be a non-negative number");
    }
    update.ratePerMinuteAudio = ratePerMinuteAudio;
  }

  if (ratePerMinuteVideo !== undefined) {
    if (!isValidRate(ratePerMinuteVideo)) {
      throw new AppError(400, "ratePerMinuteVideo must be a non-negative number");
    }
    update.ratePerMinuteVideo = ratePerMinuteVideo;
  }

  if (
    update.ratePerMinuteAudio === undefined &&
    update.ratePerMinuteVideo === undefined
  ) {
    throw new AppError(
      400,
      "provide ratePerMinuteAudio and/or ratePerMinuteVideo",
    );
  }

  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId: req.user.id },
    update,
    { returnDocument: "after", upsert: true, setDefaultsOnInsert: true },
  );

  res.status(200).json({
    ratePerMinuteAudio: profile.ratePerMinuteAudio,
    ratePerMinuteVideo: profile.ratePerMinuteVideo,
  });
};
