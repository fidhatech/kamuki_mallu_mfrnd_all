import * as dev from "./dev.js";

// A registry, exactly like services/otp/channels: adding Razorpay means adding a file and a
// line here, and nothing else in the codebase learns that a gateway exists.
const providers = { dev };

export const getProvider = (name = process.env.TOPUP_PROVIDER || "dev") => providers[name] ?? null;

export const availableProviders = () =>
  Object.values(providers)
    .filter((p) => p.isConfigured())
    .map((p) => p.name);
