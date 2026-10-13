import mongoose from "mongoose";
import PaymentOrder from "../models/PaymentOrder.js";
import TopupCatalog from "../models/TopupCatalog.js";
import { getPayoutRate } from "./payoutService.js";
import Wallet from "../models/Wallet.js";
import { applyTransaction } from "./walletService.js";
import { getProvider } from "./topup/providers/index.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import appLogger from "../utils/appLogger.js";
import { notifyPayment } from "./pushService.js";

// Credits are abstract integers, not currency. What a user pays for coins is one admin-set
// ratio (TopupCatalog.purchaseRate: "₹amount buys N coins"); a pack is priced at it, rounded to
// the paisa, unless the admin gave that pack its own price (a deal: ₹199 for 3600 coins). It is separate from what a creator's withdrawal pays per coin
// (PayoutPolicy.payoutRate, set on the Payouts page): buy at ₹5, cash out at ₹1, and the
// ₹4 between is the platform's margin. Admins set the purchase value and pack sizes from the
// console (`/api/admin/coins`); until they save packs, these sizes apply.
const CURRENCY = "INR";
const DEFAULT_PACKAGES = [
  { id: "starter", credits: 100 },
  { id: "regular", credits: 500 },
  { id: "premium", credits: 1200 },
  { id: "mega", credits: 3000 },
];
const MAX_PACKAGES = 12;
const MAX_CREDITS = 1_000_000;
// Razorpay's minimum charge is ₹1, so no pack may cost less.
const MIN_AMOUNT_MINOR = 100;
const MAX_RATE_AMOUNT_MINOR = 100_000_00; // ₹1,00,000 — only catches a typo
const PACK_ID = /^[a-z0-9-]{1,32}$/;


/**
 * What users pay: `{ amountMinor, credits }` — amountMinor paise buys `credits` coins. Falls back
 * to a per-coin value saved before the ratio existed, then to the withdrawal value.
 */
const purchaseRate = async (catalog) => {
  const doc = catalog ?? (await TopupCatalog.findOne({ singleton: "singleton" }));
  if (doc?.purchaseRate?.amountMinor && doc?.purchaseRate?.credits) {
    return { amountMinor: doc.purchaseRate.amountMinor, credits: doc.purchaseRate.credits };
  }
  if (doc?.purchaseValueMinor) return { amountMinor: doc.purchaseValueMinor, credits: 1 };
  // Nothing set yet: coins cost what they pay out, so the platform starts at break-even.
  return getPayoutRate();
};

/** A pack's price at the rate, rounded to the nearest paisa. */
const priceFor = (credits, rate) => Math.round((credits * rate.amountMinor) / rate.credits);

const priced = (packs, rate) =>
  packs.map((p) => ({
    id: p.id,
    credits: p.credits,
    amountMinor: p.amountMinor ?? priceFor(p.credits, rate),
    customPrice: p.amountMinor != null,
    // What the pack would cost at the rate — the app strikes it through beside a cheaper deal price.
    regularAmountMinor: priceFor(p.credits, rate),
    currency: CURRENCY,
  }));

const packSizes = async () => {
  const catalog = await TopupCatalog.findOne({ singleton: "singleton" });
  return catalog?.packages?.length ? catalog.packages : DEFAULT_PACKAGES;
};

const currentPackages = async () => priced(await packSizes(), await purchaseRate());

export const listPackages = async () => ({
  packages: await currentPackages(),
  provider: process.env.TOPUP_PROVIDER || "dev",
});

export const getCoinSettings = async () => {
  const catalog = await TopupCatalog.findOne({ singleton: "singleton" });
  const [rate, withdrawal] = await Promise.all([purchaseRate(catalog), getPayoutRate()]);
  return {
    purchaseRate: rate,
    // Read-only here — set on the Payouts page. Shown so the margin per coin is visible.
    withdrawalRate: withdrawal,
    currency: CURRENCY,
    packages: priced(catalog?.packages?.length ? catalog.packages : DEFAULT_PACKAGES, rate),
    updatedAt: catalog?.updatedAt ?? null,
  };
};

const normalizePacks = (packages) => {
  if (!Array.isArray(packages) || packages.length < 1 || packages.length > MAX_PACKAGES) {
    throw new AppError(400, `packages must be a list of 1 to ${MAX_PACKAGES} packs`);
  }
  const seen = new Set();
  return packages.map((p, i) => {
    const credits = p?.credits;
    if (!Number.isInteger(credits) || credits < 1 || credits > MAX_CREDITS) {
      throw new AppError(400, `packages[${i}].credits must be a whole number from 1 to ${MAX_CREDITS}`);
    }
    let id = p.id;
    if (id !== undefined && (typeof id !== "string" || !PACK_ID.test(id))) {
      throw new AppError(400, `packages[${i}].id must be lowercase letters, digits or dashes`);
    }
    // A pack keeps its id (an app mid-purchase still resolves it); a new one gets one from its size.
    if (!id) {
      id = `pack-${credits}`;
      for (let n = 2; seen.has(id); n += 1) id = `pack-${credits}-${n}`;
    }
    if (seen.has(id)) throw new AppError(400, `duplicate package id "${id}"`);
    seen.add(id);
    const amountMinor = p.amountMinor ?? undefined;
    if (
      amountMinor !== undefined &&
      (!Number.isInteger(amountMinor) || amountMinor < MIN_AMOUNT_MINOR || amountMinor > MAX_RATE_AMOUNT_MINOR)
    ) {
      throw new AppError(400, `packages[${i}].amountMinor must be whole paise from ${MIN_AMOUNT_MINOR} to ${MAX_RATE_AMOUNT_MINOR}`);
    }
    return amountMinor === undefined ? { id, credits } : { id, credits, amountMinor };
  });
};

/**
 * Set the purchase rate ("₹amount buys N coins": `{ amountMinor, credits }`) and/or replace the
 * packs (`{ id?, credits, amountMinor? }` — a pack with no amountMinor follows the rate). Either
 * may be sent alone. Rejected if any pack would cost under ₹1. The
 * withdrawal value is not touched here; it belongs to the payout policy.
 */
export const setCoinSettings = async ({ purchaseRate: rate, packages } = {}, adminId) => {
  if (rate === undefined && packages === undefined) {
    throw new AppError(400, "provide purchaseRate and/or packages");
  }
  if (rate !== undefined) {
    if (!rate || typeof rate !== "object") throw new AppError(400, "purchaseRate must be { amountMinor, credits }");
    if (!Number.isInteger(rate.amountMinor) || rate.amountMinor < 1 || rate.amountMinor > MAX_RATE_AMOUNT_MINOR) {
      throw new AppError(400, `purchaseRate.amountMinor must be whole paise from 1 to ${MAX_RATE_AMOUNT_MINOR}`);
    }
    if (!Number.isInteger(rate.credits) || rate.credits < 1 || rate.credits > MAX_CREDITS) {
      throw new AppError(400, `purchaseRate.credits must be a whole number of coins from 1 to ${MAX_CREDITS}`);
    }
  }
  const packs = packages === undefined ? await packSizes() : normalizePacks(packages);
  const nextRate = rate ? { amountMinor: rate.amountMinor, credits: rate.credits } : await purchaseRate();
  const cheap = priced(packs, nextRate).find((p) => p.amountMinor < MIN_AMOUNT_MINOR);
  if (cheap) {
    throw new AppError(400, `the ${cheap.credits}-coin pack would cost under ₹1 — raise the price or the pack size`);
  }

  await TopupCatalog.findOneAndUpdate(
    { singleton: "singleton" },
    {
      ...(packages !== undefined ? { packages: packs } : {}),
      ...(rate ? { purchaseRate: nextRate, $unset: { purchaseValueMinor: "" } } : {}),
      ...(adminId ? { updatedBy: adminId } : {}),
    },
    { upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  return getCoinSettings();
};

const requireProvider = () => {
  const provider = getProvider();
  if (!provider) {
    throw new AppError(503, `unknown topup provider "${process.env.TOPUP_PROVIDER}"`);
  }
  return provider;
};

export const createOrder = async (userId, { packageId }) => {
  if (!packageId) throw new AppError(400, "packageId is required");

  const packages = await currentPackages();
  const pack = packages.find((p) => p.id === packageId);
  if (!pack) {
    throw new AppError(400, `packageId must be one of: ${packages.map((p) => p.id).join(", ")}`);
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

// An order still open to being paid. `failed` is included because one Razorpay order can take
// several attempts: a declined first try sends `payment.failed`, and a successful retry on the
// same order sends `payment.captured` after it — that later success must still credit.
const SETTLEABLE = ["created", "failed"];

// Shared by the webhook, the client-side verify endpoint and the sync endpoint: the idempotency
// guard is this conditional status transition, not a lookup-then-write, so whichever arrives
// first wins and the rest become harmless no-ops — the wallet is credited exactly once no
// matter how many times each path fires or in what order they race.
const claimAndCredit = async (order, providerPaymentId) => {
  const claimed = await PaymentOrder.findOneAndUpdate(
    { _id: order._id, status: { $in: SETTLEABLE } },
    { status: "paid", providerPaymentId, paidAt: new Date(), $unset: { failureReason: "" } },
    { returnDocument: "after" }
  );

  if (!claimed) {
    appLogger.info(`Ignored duplicate topup settlement for order ${order._id}`, "TOPUP");
    return { credited: false, order: serializeOrder(order) };
  }

  await applyTransaction(order.userId, "topup", order.credits, order._id.toString());
  notifyPayment({
    userId: order.userId,
    orderId: order._id,
    credits: order.credits,
    amountMinor: order.amountMinor,
  });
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
  if (!SETTLEABLE.includes(order.status)) {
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

/**
 * Settles an order by asking the provider directly, with no checkout signature — for when the
 * payment SDK reported a failure or cancel (common when a UPI app hands back to the app) yet
 * the payment went through, and the webhook has not arrived. Same idempotent claim as the
 * webhook and verify, so it is safe to call any number of times.
 */
export const syncOrder = async (userId, orderId) => {
  if (!mongoose.isValidObjectId(orderId)) throw new AppError(404, "order not found");
  const order = await PaymentOrder.findOne({ _id: orderId, userId });
  if (!order) throw new AppError(404, "order not found");
  if (!SETTLEABLE.includes(order.status)) return { credited: false, order: serializeOrder(order) };

  const provider = getProvider(order.provider);
  if (typeof provider?.fetchPaidPayment !== "function") {
    return { credited: false, order: serializeOrder(order) };
  }
  const paymentId = await provider.fetchPaidPayment({
    providerOrderId: order.providerOrderId,
    amountMinor: order.amountMinor,
    currency: order.currency,
    mode: order.mode,
  });
  if (!paymentId) return { credited: false, order: serializeOrder(order) };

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

  notifyPayment({
    userId: order.userId,
    orderId: order._id,
    credits: order.credits,
    amountMinor: order.amountMinor,
    refunded: true,
  });
  return serializeOrder(refunded);
};
