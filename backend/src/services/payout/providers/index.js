import * as manual from "./manual.js";
import * as razorpayx from "./razorpayx.js";

// A registry, exactly like services/topup/providers and services/otp/channels: adding another
// payout provider means adding a file and a line here, and nothing else in the codebase learns
// that it exists.
const providers = { manual, razorpayx };

export const getProvider = (name = process.env.PAYOUT_PROVIDER || "manual") => providers[name] ?? null;

export const availableProviders = () =>
  Object.values(providers)
    .filter((p) => p.isConfigured())
    .map((p) => p.name);
