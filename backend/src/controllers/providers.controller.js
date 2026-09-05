import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { isOnline } from "../realtime/presence.js";

export const listProviders = async (req, res) => {
  const providers = await User.find({ role: "service_provider" });
  const profiles = await ServiceProviderProfile.find({
    userId: { $in: providers.map((p) => p._id) },
  });
  const rateByUserId = new Map(
    profiles.map((p) => [
      p.userId.toString(),
      { audio: p.pricing.audioPerMinute, video: p.pricing.videoPerMinute },
    ]),
  );

  const result = providers.map((p) => {
    const rates = rateByUserId.get(p._id.toString());
    return {
      id: p._id.toString(),
      name: p.name,
      ratePerMinuteAudio: rates?.audio ?? 0,
      ratePerMinuteVideo: rates?.video ?? 0,
      online: isOnline(p._id.toString()),
    };
  });

  res.status(200).json({ providers: result });
};
