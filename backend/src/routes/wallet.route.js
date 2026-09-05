import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  getWallet,
  getTopupPackages,
  postTopupOrder,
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
 *       The only provider today is `dev`, which refuses to run when NODE_ENV=production —
 *       an unauthenticated endpoint that credits wallets on request must not ship live.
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
