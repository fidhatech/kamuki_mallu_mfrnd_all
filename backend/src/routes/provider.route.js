import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { setRate } from "../controllers/provider.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/provider/rate:
 *   patch:
 *     summary: Set the authenticated service provider's per-minute call rate
 *     tags: [Provider]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ratePerMinute]
 *             properties:
 *               ratePerMinute: { type: number, minimum: 0 }
 *     responses:
 *       200:
 *         description: Updated rate.
 *       400:
 *         description: Validation error.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/rate", requireAuth, requireRole("service_provider"), setRate);

export default router;
