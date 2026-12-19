import * as dev from "./dev.js";
import * as razorpay from "./razorpay.js";

// A registry, exactly like services/otp/channels: adding another gateway means adding a file
// and a line here, and nothing else in the codebase learns that it exists.
const providers = { dev, razorpay };

export const getProvider = (name = process.env.TOPUP_PROVIDER || "dev") => providers[name] ?? null;

export const availableProviders = () =>
  Object.values(providers)
    .filter((p) => p.isConfigured())
    .map((p) => p.name);
