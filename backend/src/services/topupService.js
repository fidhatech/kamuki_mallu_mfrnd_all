import mongoose from "mongoose";
import PaymentOrder from "../models/PaymentOrder.js";
import Wallet from "../models/Wallet.js";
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

  // `mode` (test/live) is pinned onto the order now and used for every later provider call
  // against it (verify, refund) — see razorpay.js's requireKeyPair for why re-resolving "the
  // currently active mode" at that point would be wrong.
  const { providerOrderId, mode } = await provider.createOrder({
    orderId: order._id.toString(),
    amountMinor: pack.amountMinor,
    currency: pack.currency,
    userId: String(userId),
  });

  order.providerOrderId = providerOrderId;
  if (mode) order.mode = mode;
  await order.save();

  return serializeOrder(order);
};

export const serializeOrder = (order) => ({
  id: order._id.toString(),
  userId: order.userId?.toString?.() ?? String(order.userId),
  packageId: order.packageId ?? null,
  credits: order.credits,
  amountMinor: order.amountMinor,
  currency: order.currency,
  provider: order.provider,
  mode: order.mode ?? null,
  providerOrderId: order.providerOrderId ?? null,
  providerPaymentId: order.providerPaymentId ?? null,
  status: order.status,
  paidAt: order.paidAt ?? null,
  failureReason: order.failureReason ?? null,
  refundId: order.refundId ?? null,
  refundedAt: order.refundedAt ?? null,
  createdAt: order.createdAt,
});

// Shared by the webhook and the client-side verify endpoint: the idempotency guard is this
// conditional status transition, not a lookup-then-write, so whichever of the two arrives
// first wins and the other becomes a harmless no-op — the wallet is credited exactly once no
// matter how many times either path fires or in what order they race.
const claimAndCredit = async (order, providerPaymentId) => {
  const claimed = await PaymentOrder.findOneAndUpdate(
    { _id: order._id, status: "created" },
    { status: "paid", providerPaymentId, paidAt: new Date() },
    { returnDocument: "after" }
  );

  if (!claimed) {
    appLogger.info(`Ignored duplicate topup settlement for order ${order._id}`, "TOPUP");
    return { credited: false, order: serializeOrder(order) };
  }

  await applyTransaction(order.userId, "topup", order.credits, order._id.toString());
  return { credited: true, order: serializeOrder(claimed) };
};

/**
 * Apply a provider webhook callback. `rawBody`/`headers` are only used by providers whose
 * signature verification needs the exact request bytes (razorpay.js) — dev.js ignores them.
 */
export const handleWebhook = async (payload, { rawBody, headers } = {}) => {
  const provider = requireProvider();
  const { providerOrderId, providerPaymentId, status, failureReason } = await provider.parseWebhook({
    body: payload,
    rawBody,
    headers,
  });

  // An event this provider sends but that doesn't correspond to a payment outcome we act on
  // (e.g. a refund webhook, or an order/payment event we don't key off of). Acknowledged, not
  // an error, so the provider does not retry it forever — and never treated as a paid order.
  if (status === "ignored") {
    return { credited: false, order: null };
  }

  const order = await PaymentOrder.findOne({ provider: provider.name, providerOrderId });
  if (!order) throw new AppError(404, "order not found");

  if (status === "failed") {
    const failed = await PaymentOrder.findOneAndUpdate(
      { _id: order._id, status: "created" },
      { status: "failed", providerPaymentId, failureReason: failureReason ?? null },
      { returnDocument: "after" }
    );
    return { credited: false, order: serializeOrder(failed ?? order) };
  }

  if (status !== "paid") {
    throw new AppError(400, `unsupported webhook status "${status}"`);
  }

  return claimAndCredit(order, providerPaymentId);
};

export const listOrders = async (userId, { cursor, limit } = {}) => {
  const page = await paginate(PaymentOrder, { userId }, { cursor, limit: parseLimit(limit) });
  return { orders: page.rows.map(serializeOrder), nextCursor: page.nextCursor };
};

// Public, non-sensitive config the app needs to open the payment SDK — currently just the
// active key id and mode. Whichever mode is active is resolved fresh on every call (it's a
// DB-backed admin toggle, not an env var), so this always reflects the current switch state
// without the app needing to restart or recompile.
export const getTopupConfig = async () => {
  const provider = requireProvider();
  const extra = typeof provider.publicConfig === "function" ? await provider.publicConfig() : {};
  return { provider: provider.name, ...extra };
};

/**
 * The client-side fast path: right after the payment SDK reports success, the app calls this
 * with the checkout signature so the wallet can be credited before the webhook even arrives.
 * NOT a replacement for the webhook — it is a second, independent caller of the exact same
 * idempotent claim-and-credit step, so whichever lands first wins and the other is a no-op.
 * A verify failure here is not trusted to prove a failed payment (the app itself cannot tell
 * a rejected signature from a network hiccup), so it never marks the order failed — the
 * webhook remains the sole authority for that.
 */
export const verifyOrder = async (userId, { orderId, paymentId, signature }) => {
  if (!orderId || !paymentId || !signature) {
    throw new AppError(400, "orderId, paymentId and signature are required");
  }

  const provider = requireProvider();
  if (typeof provider.verifyPayment !== "function") {
    throw new AppError(400, `${provider.name} provider does not support client-side verification`);
  }

  const order = await PaymentOrder.findOne({ _id: orderId, userId });
  if (!order) throw new AppError(404, "order not found");
  if (order.provider !== provider.name) {
    throw new AppError(409, "order was created under a different payment provider");
  }
  if (order.status !== "created") {
    // Already settled (by the webhook, or a prior verify call) — not an error.
    return { credited: false, order: serializeOrder(order) };
  }

  const valid = await provider.verifyPayment({
    providerOrderId: order.providerOrderId,
    providerPaymentId: paymentId,
    signature,
    mode: order.mode,
  });
  if (!valid) throw new AppError(400, "invalid payment signature");

  return claimAndCredit(order, paymentId);
};

// ── Admin ──────────────────────────────────────────────────────────────

export const listOrdersAdmin = async ({ cursor, limit, status } = {}) => {
  const filter = {};
  if (status !== undefined) {
    if (!["created", "paid", "failed", "refunded"].includes(status)) {
      throw new AppError(400, "status must be one of: created, paid, failed, refunded");
    }
    filter.status = status;
  }
  const page = await paginate(PaymentOrder, filter, { cursor, limit: parseLimit(limit) });
  return { orders: page.rows.map(serializeOrder), nextCursor: page.nextCursor };
};

export const getAdminPaymentSettings = async () => {
  const provider = requireProvider();
  if (typeof provider.getMode !== "function") {
    return { provider: provider.name, mode: null, availableModes: [] };
  }
  const mode = await provider.getMode();
  const availableModes = ["test", "live"].filter((m) => provider.isModeConfigured(m));
  return { provider: provider.name, mode, availableModes };
};

export const setAdminPaymentMode = async (mode, adminId) => {
  const provider = requireProvider();
  if (typeof provider.setMode !== "function") {
    throw new AppError(400, `${provider.name} provider has no switchable mode`);
  }
  const result = await provider.setMode(mode, adminId);
  return { provider: provider.name, ...result };
};

/**
 * Reverses a paid top-up: refunds the payment with the provider, then debits the credits
 * back out of the wallet. Blocked with 422 if the wallet no longer holds enough balance to
 * reverse — those credits have already been spent on calls/chat/content/subscriptions, and
 * silently letting the wallet go negative (or partially crediting) would be worse than
 * refusing and telling the admin why.
 *
 * The provider refund call happens BEFORE the DB transaction below, deliberately: it is the
 * one step that cannot be rolled back, so it must succeed first. If the DB half then fails
 * (e.g. a concurrent spend dropped the balance between the check and the transaction), the
 * error is logged loudly for manual reconciliation — Razorpay has already returned the money
 * to the user by that point, and there is no way to undo that from here.
 */
export const refundOrder = async (orderId, adminId) => {
  const provider = requireProvider();
  if (typeof provider.refundPayment !== "function") {
    throw new AppError(400, `${provider.name} provider does not support refunds`);
  }

  const order = await PaymentOrder.findById(orderId);
  if (!order) throw new AppError(404, "order not found");
  if (order.status !== "paid") {
    throw new AppError(409, `order is "${order.status}", not "paid" — nothing to refund`);
  }

  const wallet = await Wallet.findOne({ userId: order.userId });
  if (!wallet || wallet.balance < order.credits) {
    throw new AppError(
      422,
      "user's wallet balance is below the credited amount — those credits have already been spent and cannot be reversed"
    );
  }

  const { refundId } = await provider.refundPayment({
    providerPaymentId: order.providerPaymentId,
    amountMinor: order.amountMinor,
    mode: order.mode,
  });

  const session = await mongoose.startSession();
  let refunded;
  try {
    await session.withTransaction(async () => {
      const claimed = await PaymentOrder.findOneAndUpdate(
        { _id: order._id, status: "paid" },
        { status: "refunded", refundId, refundedAt: new Date(), refundedBy: adminId ?? null },
        { session, returnDocument: "after" }
      );
      if (!claimed) {
        throw new AppError(409, "order was already refunded or changed state");
      }
      await applyTransaction(order.userId, "topup_reversal", -order.credits, order._id.toString(), session);
      refunded = claimed;
    });
  } catch (err) {
    appLogger.error(
      `${provider.name} refund ${refundId} for order ${order._id} succeeded upstream but the ` +
        `local reversal failed (${err.message}) — needs manual reconciliation`,
      "TOPUP",
      err
    );
    throw err;
  } finally {
    await session.endSession();
  }

  return serializeOrder(refunded);
};
