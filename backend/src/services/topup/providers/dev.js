import { AppError } from "../../../utils/AppError.js";

// The only provider that exists today. It mints no money and talks to nothing: it hands
// back a fake order id and treats any webhook naming a known order as a successful payment.
//
// It REFUSES to run in production. An unauthenticated endpoint that credits wallets on
// request is the same class of hole as leaving the dev-only seed routes mounted, and this
// seam should not become one the day it ships.
const assertUsable = () => {
  if (process.env.NODE_ENV === "production") {
    throw new AppError(
      503,
      "the dev topup provider is disabled in production — configure a real payment provider"
    );
  }
};

export const name = "dev";

export const isConfigured = () => process.env.NODE_ENV !== "production";

export const createOrder = async ({ orderId }) => {
  assertUsable();
  return { providerOrderId: `dev_${orderId}` };
};

/**
 * Verify and normalise a provider callback. A real provider validates a signature here and
 * throws on a mismatch — that is the whole reason this is a provider method and not
 * controller code. Takes the same `{ body, rawBody, headers }` shape razorpay.js needs (raw
 * bytes + headers for signature verification) even though this adapter only reads `body`.
 */
export const parseWebhook = async ({ body = {} } = {}) => {
  assertUsable();

  const { providerOrderId, providerPaymentId, status = "paid" } = body;
  if (!providerOrderId) throw new AppError(400, "providerOrderId is required");
  if (!["paid", "failed"].includes(status)) {
    throw new AppError(400, "status must be paid or failed");
  }

  return {
    providerOrderId: String(providerOrderId),
    providerPaymentId: providerPaymentId ? String(providerPaymentId) : `devpay_${providerOrderId}`,
    status,
  };
};
