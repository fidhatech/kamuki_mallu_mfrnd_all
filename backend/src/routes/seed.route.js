import express from "express";
import { seedUser, seedTopup } from "../controllers/seed.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/seed/user:
 *   post:
 *     summary: "[Dev only] Create or upsert a test user, optionally seeding wallet balance"
 *     tags: [Seed (dev only)]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password, name, role]
 *             properties:
 *               email: { type: string, format: email }
 *               password: { type: string }
 *               name: { type: string }
 *               role: { type: string, enum: [admin, user, service_provider] }
 *               ratePerMinute: { type: number, minimum: 0, description: "Convenience — sets both audio and video rates (service_provider only)" }
 *               ratePerMinuteAudio: { type: number, minimum: 0, description: "Audio call rate; overrides ratePerMinute (service_provider only)" }
 *               ratePerMinuteVideo: { type: number, minimum: 0, description: "Video call rate; overrides ratePerMinute (service_provider only)" }
 *               initialBalance: { type: integer, description: "Credits to add via the wallet ledger; omit to leave the wallet untouched" }
 *     responses:
 *       200:
 *         description: Existing user updated.
 *       201:
 *         description: New user created.
 *       400:
 *         description: Validation error.
 */
router.post("/user", seedUser);

/**
 * @swagger
 * /api/seed/topup:
 *   post:
 *     summary: "[Dev only] Top up an existing user's wallet by email"
 *     tags: [Seed (dev only)]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, amount]
 *             properties:
 *               email: { type: string, format: email }
 *               amount: { type: integer, description: "Positive integer credits to add" }
 *     responses:
 *       200:
 *         description: Updated wallet balance and the recorded transaction.
 *       400:
 *         description: Validation error.
 *       404:
 *         description: No user with that email.
 */
router.post("/topup", seedTopup);

export default router;
