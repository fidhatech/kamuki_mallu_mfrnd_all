import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  getWallet,
  getTopupPackages,
  getTopupConfigHandler,
  postTopupOrder,
  postTopupVerify,
  postTopupSync,
  getTopupOrders,
  postTopupWebhook,
} from "../controllers/wallet.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/wallet/topup/webhook:
 *   post:
 *     summary: Payment provider callback
 *     description: >
 *       Unauthenticated by design — the caller is the payment provider, not the user.
 *       Authenticity is the provider adapter's job (signature verification), which is why it
 *       lives in `services/topup/providers/*` rather than here.
 *
 *
 *       Idempotent: the wallet is credited by the same conditional update that moves the
 *       order out of `created`, so a webhook replayed any number of times, even
 *       simultaneously, credits exactly once.
 *
 *
 *       Authenticity for the `razorpay` provider is an HMAC signature over the raw request
 *       body (`X-Razorpay-Signature`, checked against `RAZORPAY_WEBHOOK_SECRET`) — a request
 *       that fails this check is rejected before anything is looked up. `dev` moves no real
 *       money and refuses to run when NODE_ENV=production.
 *     tags: [Wallet]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [providerOrderId]
 *             properties:
 *               providerOrderId: { type: string }
 *               providerPaymentId: { type: string }
 *               status: { type: string, enum: [paid, failed], default: paid }
 *               failureReason: { type: string }
 *     responses:
 *       200:
 *         description: Whether this callback credited the wallet, and the order's state.
 *       400:
 *         description: Malformed callback.
 *       404:
 *         description: No such order.
 *       503:
 *         description: No usable topup provider is configured.
 */
// Declared before the auth middleware below: the provider has no user token.
router.post("/topup/webhook", postTopupWebhook);

router.use(requireAuth);

/**
 * @swagger
 * /api/wallet:
 *   get:
 *     summary: Get the authenticated user's wallet balance and recent transactions
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Current balance (credits) and up to 20 most recent ledger entries, newest first.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: The account has no wallet (e.g. admin).
 */
router.get("/", getWallet);

/**
 * @swagger
 * /api/wallet/topup/packages:
 *   get:
 *     summary: The purchasable credit packs
 *     description: >
 *       `amountMinor` is in the smallest currency unit (paise for INR). Credits themselves
 *       are abstract integers — this catalogue is the only place money maps to them.
 *       Each pack: `{ id, credits, amountMinor, customPrice, regularAmountMinor, currency }`.
 *       `regularAmountMinor` is what the pack would cost at the base rate; when it is above
 *       `amountMinor` the pack is a deal — show it struck through beside the real price.
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: The catalogue and the active provider.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/topup/packages", getTopupPackages);

/**
 * @swagger
 * /api/wallet/topup/config:
 *   get:
 *     summary: Payment SDK config the app needs to open checkout
 *     description: >
 *       `keyId` is a Razorpay *public* key id — safe to hand to the client, since Checkout is
 *       designed to run with it directly. `mode` (test/live) reflects the admin console's
 *       runtime toggle, not a build-time setting, so the app never needs to hardcode a key or
 *       be recompiled to follow a test/live switch — it just calls this before every checkout.
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ provider, mode, keyId }"
 *       401:
 *         description: Missing or invalid token.
 *       503:
 *         description: No usable topup provider is configured for the active mode.
 */
router.get("/topup/config", getTopupConfigHandler);

/**
 * @swagger
 * /api/wallet/topup/order:
 *   post:
 *     summary: Create a topup order
 *     description: >
 *       Creates the order and asks the provider for its own order id. NOTHING is credited
 *       here — credits arrive only when the provider calls the webhook back.
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [packageId]
 *             properties:
 *               packageId: { type: string, example: starter }
 *     responses:
 *       201:
 *         description: The created order, including the provider order id the client hands to the payment SDK.
 *       400:
 *         description: Missing or unknown packageId.
 *       401:
 *         description: Missing or invalid token.
 *       503:
 *         description: No usable topup provider is configured (the dev provider is disabled in production).
 */
router.post("/topup/order", postTopupOrder);

/**
 * @swagger
 * /api/wallet/topup/verify:
 *   post:
 *     summary: Client-side fast path after the payment SDK reports success
 *     description: >
 *       Optional accelerant, not a replacement for the webhook: verifies the checkout
 *       signature Razorpay hands the app and, if valid, credits the wallet immediately rather
 *       than waiting for the webhook to arrive. Idempotent against the webhook — whichever of
 *       the two arrives first credits the wallet, the other becomes a no-op. Safe to call
 *       even if the webhook already landed (`credited: false` back, no error).
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [orderId, paymentId, signature]
 *             properties:
 *               orderId: { type: string, description: The internal order id from POST /topup/order's response. }
 *               paymentId: { type: string, description: razorpay_payment_id from Checkout's success callback. }
 *               signature: { type: string, description: razorpay_signature from Checkout's success callback. }
 *     responses:
 *       200:
 *         description: Whether this call credited the wallet, and the order's current state.
 *       400:
 *         description: Missing fields, an invalid signature, or the provider doesn't support this.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such order for this user.
 *       409:
 *         description: The order was created under a different payment provider.
 */
router.post("/topup/verify", postTopupVerify);

/**
 * @swagger
 * /api/wallet/topup/orders/{id}/sync:
 *   post:
 *     summary: Settle an order by asking the payment provider directly
 *     description: >
 *       For when Checkout reported a failure or cancel but the payment may still have gone
 *       through (a UPI app hand-off often reports that way) and the webhook has not arrived.
 *       The backend looks the order up with Razorpay; a captured payment credits the wallet,
 *       and an authorized one for the full amount is captured first. Idempotent against the
 *       webhook and verify — whichever lands first credits, the rest are no-ops.
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *         description: The internal order id from POST /topup/order's response.
 *     responses:
 *       200:
 *         description: Whether this call credited the wallet, and the order's current state.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such order for this user.
 *       502:
 *         description: The payment provider could not be reached.
 */
router.post("/topup/orders/:id/sync", postTopupSync);

/**
 * @swagger
 * /api/wallet/topup/orders:
 *   get:
 *     summary: The caller's topup order history
 *     tags: [Wallet]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of orders and nextCursor.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/topup/orders", getTopupOrders);

export default router;
