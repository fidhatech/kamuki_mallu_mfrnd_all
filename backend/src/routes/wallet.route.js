import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { getWallet } from "../controllers/wallet.controller.js";

const router = express.Router();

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
router.get("/", requireAuth, getWallet);

export default router;
