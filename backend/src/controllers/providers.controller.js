import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import { isOnline } from "../realtime/presence.js";

// Legacy list, superseded by the richer /api/creators discovery feed. Kept for the
// test-frontend, but it now hides unapproved creators like every other public surface —
// an unapproved creator cannot be called, so listing them only produces dead buttons.
export const listProviders = async (req, res) => {
  const profiles = await ServiceProviderProfile.find({ "verification.state": "approved" });
  const providers = await User.find({
    _id: { $in: profiles.map((p) => p.userId) },
    role: "service_provider",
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
