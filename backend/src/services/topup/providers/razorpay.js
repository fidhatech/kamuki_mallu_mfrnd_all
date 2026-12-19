import crypto from "node:crypto";
import Razorpay from "razorpay";
import { AppError } from "../../../utils/AppError.js";
import PaymentGatewaySetting from "../../../models/PaymentGatewaySetting.js";
import appLogger from "../../../utils/appLogger.js";

// The only module that imports the Razorpay SDK or reads its keys — same containment as
// services/otp/providers/msg91.js and services/storage/providers/s3.js. Tests mock this file
// at the module boundary; no test ever calls the real Razorpay API.

export const name = "razorpay";

const MODES = ["test", "live"];

const keyPairFor = (mode) =>
  mode === "live"
    ? { keyId: process.env.RAZORPAY_LIVE_KEY_ID, keySecret: process.env.RAZORPAY_LIVE_KEY_SECRET }
    : { keyId: process.env.RAZORPAY_TEST_KEY_ID, keySecret: process.env.RAZORPAY_TEST_KEY_SECRET };

export const isModeConfigured = (mode) => {
  const pair = keyPairFor(mode);
  return Boolean(pair.keyId && pair.keySecret);
};

// A provider "exists" if at least one full key pair is present, regardless of which mode is
// currently active — the coarse, synchronous check availableProviders() uses. Which pair is
// actually USED for a given call is resolved per-request from the DB-backed mode (below), so
// this cannot itself be async.
export const isConfigured = () => MODES.some(isModeConfigured);

// Which key pair is active is a runtime admin-console toggle, not an env var — flipping it
// must never require a backend restart. Falls back to RAZORPAY_DEFAULT_MODE only when no
// setting document exists yet (e.g. right after first deploy, before an admin has touched it).
export const getMode = async () => {
  const setting = await PaymentGatewaySetting.findOne({ provider: name });
  const mode = setting?.mode || process.env.RAZORPAY_DEFAULT_MODE || "test";
  return MODES.includes(mode) ? mode : "test";
};

export const setMode = async (mode, adminId) => {
  if (!MODES.includes(mode)) {
    throw new AppError(400, `mode must be one of: ${MODES.join(", ")}`);
  }
  if (!isModeConfigured(mode)) {
    throw new AppError(
      422,
      `cannot switch to ${mode} mode — RAZORPAY_${mode.toUpperCase()}_KEY_ID/SECRET is not configured`
    );
  }

  const setting = await PaymentGatewaySetting.findOneAndUpdate(
    { provider: name },
    { mode, updatedBy: adminId ?? null },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  return { mode: setting.mode, updatedAt: setting.updatedAt };
};

// Resolves a SPECIFIC mode's key pair, throwing if it isn't configured. Used both for "the
// currently active mode" (order creation, public config) and for "whatever mode a given
// order actually ran under" (verify, refund) — those are NOT always the same mode: an admin
// can switch test/live between an order being created and it being verified or refunded, and
// a payment must always be checked/refunded against the key pair it was actually made with,
// never whatever happens to be active right now.
const requireKeyPair = (mode) => {
  const pair = keyPairFor(mode);
  if (!pair.keyId || !pair.keySecret) {
    throw new AppError(
      503,
      `razorpay has no RAZORPAY_${mode.toUpperCase()}_KEY_ID/SECRET configured for ${mode} mode`
    );
  }
  return { mode, ...pair };
};

const activeKeyPair = async () => requireKeyPair(await getMode());

// The SDK client is just a thin HTTP wrapper around the key pair — cheap to construct, so a
// fresh one per call is simplest and needs no invalidation when an admin flips the mode.
const clientFor = (keyId, keySecret) => new Razorpay({ key_id: keyId, key_secret: keySecret });

// The public key id is safe to expose to the app — Razorpay Checkout is designed to run with
// it client-side. `mode` lets the app show a "test mode" notice without hardcoding anything.
export const publicConfig = async () => {
  const { mode, keyId } = await activeKeyPair();
  return { mode, keyId };
};

export const createOrder = async ({ orderId, amountMinor, currency, userId }) => {
  const { mode, keyId, keySecret } = await activeKeyPair();
  const client = clientFor(keyId, keySecret);

  let order;
  try {
    order = await client.orders.create({
      amount: amountMinor,
      currency,
      receipt: orderId,
      notes: { userId, internalOrderId: orderId },
    });
  } catch (err) {
    appLogger.error(`Razorpay order creation failed for ${orderId}: ${err.message}`, "TOPUP", err);
    throw new AppError(502, "payment provider order creation failed — please try again");
  }

  // `mode` is handed back so topupService can pin it onto the order — verify/refund below
  // must always use the mode a given order actually ran under, not whatever is active later.
  return { providerOrderId: order.id, mode };
};

const timingSafeEqualHex = (a, b) => {
  const bufA = Buffer.from(a || "", "utf8");
  const bufB = Buffer.from(b || "", "utf8");
  return bufA.length === bufB.length && bufA.length > 0 && crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Verifies `X-Razorpay-Signature`: HMAC-SHA256 of the raw request body using the webhook
 * secret (independent of the key pair, unchanged across test/live). Computed over the exact
 * bytes received — never the re-serialized parsed body, which can legitimately differ
 * byte-for-byte from what was signed (key order, whitespace).
 */
export const parseWebhook = async ({ rawBody, headers = {} }) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new AppError(503, "RAZORPAY_WEBHOOK_SECRET is not configured");

  const signature = headers["x-razorpay-signature"];
  if (!signature) throw new AppError(400, "missing X-Razorpay-Signature header");
  if (!rawBody || !rawBody.length) throw new AppError(400, "missing request body");

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  if (!timingSafeEqualHex(signature, expected)) {
    throw new AppError(400, "invalid webhook signature");
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, "webhook body is not valid JSON");
  }

  const event = payload.event;
  const entity = payload.payload?.payment?.entity ?? {};
  const providerOrderId = entity.order_id;
  const providerPaymentId = entity.id;

  if (event === "payment.captured" || event === "order.paid") {
    if (!providerOrderId) throw new AppError(400, "webhook payload missing order id");
    return { providerOrderId, providerPaymentId, status: "paid" };
  }
  if (event === "payment.failed") {
    if (!providerOrderId) throw new AppError(400, "webhook payload missing order id");
    return {
      providerOrderId,
      providerPaymentId,
      status: "failed",
      failureReason: entity.error_description ?? null,
    };
  }

  // Any other event (refund.processed, payment.authorized, ...) — acknowledge without
  // touching an order, rather than erroring, so Razorpay does not retry it forever.
  return { providerOrderId: providerOrderId ?? null, providerPaymentId: providerPaymentId ?? null, status: "ignored" };
};

/**
 * The signature Razorpay Checkout hands the client on success:
 * HMAC-SHA256(`${order_id}|${payment_id}`, key_secret) — verified with the *key secret*, a
 * different secret from the webhook one above, because it is a different channel with a
 * different threat model (a value the client itself can see).
 *
 * `mode` should be the mode the ORDER was created under (topupService passes
 * `order.mode`), not whatever is active right now — an admin can flip test/live in the gap
 * between order creation and the client completing checkout, and a signature made with the
 * test secret will never verify against the live secret (rightly so).
 */
export const verifyPayment = async ({ providerOrderId, providerPaymentId, signature, mode }) => {
  if (!providerOrderId || !providerPaymentId || !signature) return false;
  const { keySecret } = mode ? requireKeyPair(mode) : await activeKeyPair();
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${providerOrderId}|${providerPaymentId}`)
    .digest("hex");
  return timingSafeEqualHex(signature, expected);
};

/**
 * Asks Razorpay directly whether an order has been paid — the fallback for when Checkout
 * told the app the payment failed (a UPI app hand-off often does) but the money moved anyway,
 * and the webhook is late or missing. Returns the captured payment's id, or null.
 *
 * An `authorized` payment of the full amount is captured here rather than left to Razorpay's
 * auto-refund: the customer has paid, and without auto-capture enabled on the account it would
 * otherwise sit uncredited and be returned days later.
 */
export const fetchPaidPayment = async ({ providerOrderId, amountMinor, currency, mode }) => {
  if (!providerOrderId) return null;
  const { keyId, keySecret } = mode ? requireKeyPair(mode) : await activeKeyPair();
  const client = clientFor(keyId, keySecret);

  let payments;
  try {
    ({ items: payments = [] } = await client.orders.fetchPayments(providerOrderId));
  } catch (err) {
    appLogger.error(`Razorpay payment lookup failed for ${providerOrderId}: ${err.message}`, "TOPUP", err);
    throw new AppError(502, "could not reach the payment provider — please try again");
  }

  const captured = payments.find((p) => p.status === "captured");
  if (captured) return captured.id;

  const authorized = payments.find((p) => p.status === "authorized" && p.amount === amountMinor);
  if (!authorized) return null;
  try {
    await client.payments.capture(authorized.id, amountMinor, currency);
    return authorized.id;
  } catch (err) {
    appLogger.error(`Razorpay capture failed for payment ${authorized.id}: ${err.message}`, "TOPUP", err);
    return null;
  }
};

// Same historical-mode requirement as verifyPayment: a live payment id does not exist in
// Razorpay's test environment (and vice versa), so refunding must use the key pair the
// payment actually ran under, not the currently active one.
export const refundPayment = async ({ providerPaymentId, amountMinor, mode }) => {
  if (!providerPaymentId) throw new AppError(400, "providerPaymentId is required for a refund");
  const { keyId, keySecret } = mode ? requireKeyPair(mode) : await activeKeyPair();
  const client = clientFor(keyId, keySecret);

  try {
    const refund = await client.payments.refund(providerPaymentId, { amount: amountMinor });
    return { refundId: refund.id };
  } catch (err) {
    appLogger.error(
      `Razorpay refund failed for payment ${providerPaymentId}: ${err.message}`,
      "TOPUP",
      err
    );
    throw new AppError(502, "refund request to payment provider failed");
  }
};
