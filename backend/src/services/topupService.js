import PaymentOrder from "../models/PaymentOrder.js";
import { applyTransaction } from "./walletService.js";
import { getProvider } from "./topup/providers/index.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";

// Credits are abstract integers, not currency. The catalogue below is the only place that
// maps money to credits; when a real gateway lands, the prices move to a Package collection
// the admin panel can edit, and nothing else here changes.
const PACKAGES = [
  { id: "starter", credits: 100, amountMinor: 9900, currency: "INR" },
  { id: "regular", credits: 500, amountMinor: 44900, currency: "INR" },
  { id: "premium", credits: 1200, amountMinor: 99900, currency: "INR" },
  { id: "mega", credits: 3000, amountMinor: 229900, currency: "INR" },
];

export const listPackages = () => ({
  packages: PACKAGES.map((p) => ({ ...p })),
  provider: process.env.TOPUP_PROVIDER || "dev",
});

const requireProvider = () => {
  const provider = getProvider();
  if (!provider) {
    throw new AppError(503, `unknown topup provider "${process.env.TOPUP_PROVIDER}"`);
  }
  return provider;
};

export const createOrder = async (userId, { packageId }) => {
  if (!packageId) throw new AppError(400, "packageId is required");

  const pack = PACKAGES.find((p) => p.id === packageId);
  if (!pack) {
    throw new AppError(400, `packageId must be one of: ${PACKAGES.map((p) => p.id).join(", ")}`);
  }

  const provider = requireProvider();

  const order = await PaymentOrder.create({
    userId,
    packageId: pack.id,
    credits: pack.credits,
    amountMinor: pack.amountMinor,
    currency: pack.currency,
    provider: provider.name,
    status: "created",
  });

  const { providerOrderId } = await provider.createOrder({
    orderId: order._id.toString(),
    amountMinor: pack.amountMinor,
    currency: pack.currency,
    userId: String(userId),
  });

  order.providerOrderId = providerOrderId;
  await order.save();

  return serializeOrder(order);
};

export const serializeOrder = (order) => ({
  id: order._id.toString(),
  packageId: order.packageId ?? null,
  credits: order.credits,
  amountMinor: order.amountMinor,
  currency: order.currency,
  provider: order.provider,
  providerOrderId: order.providerOrderId ?? null,
  status: order.status,
  paidAt: order.paidAt ?? null,
  createdAt: order.createdAt,
});

/**
 * Apply a provider callback.
 *
 * The idempotency guard is the conditional status transition, not a lookup-then-write: only
 * the update that actually moves the order out of `created` credits the wallet, so a webhook
 * replayed ten times credits exactly once even if all ten arrive at the same instant.
 */
export const handleWebhook = async (payload) => {
  const provider = requireProvider();
  const { providerOrderId, providerPaymentId, status } = await provider.parseWebhook(payload);

  const order = await PaymentOrder.findOne({ provider: provider.name, providerOrderId });
  if (!order) throw new AppError(404, "order not found");

  if (status === "failed") {
    const failed = await PaymentOrder.findOneAndUpdate(
      { _id: order._id, status: "created" },
      { status: "failed", providerPaymentId, failureReason: payload.failureReason ?? null },
      { returnDocument: "after" }
    );
    return { credited: false, order: serializeOrder(failed ?? order) };
  }

  const claimed = await PaymentOrder.findOneAndUpdate(
    { _id: order._id, status: "created" },
    { status: "paid", providerPaymentId, paidAt: new Date() },
    { returnDocument: "after" }
  );

  if (!claimed) {
    // Already settled — a retry, or the provider's at-least-once delivery doing its job.
    appLogger.info(`Ignored duplicate topup webhook for order ${order._id}`, "TOPUP");
    return { credited: false, order: serializeOrder(order) };
  }

  await applyTransaction(order.userId, "topup", order.credits, order._id.toString());

  return { credited: true, order: serializeOrder(claimed) };
};

export const listOrders = async (userId, { cursor, limit } = {}) => {
  const page = await paginate(PaymentOrder, { userId }, { cursor, limit: parseLimit(limit) });
  return { orders: page.rows.map(serializeOrder), nextCursor: page.nextCursor };
};
