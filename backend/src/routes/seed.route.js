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
 *             required: [name, role]
 *             properties:
 *               phone: { type: string, description: "Required for user/service_provider. E.164 or bare national number.", example: "+919876543210" }
 *               email: { type: string, format: email, description: "Required for admin; optional profile data otherwise." }
 *               password: { type: string, description: "Required for admin only — OTP roles have no password." }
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
 *     summary: "[Dev only] Top up an existing user's wallet by phone or email"
 *     tags: [Seed (dev only)]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amount]
 *             properties:
 *               phone: { type: string, description: "Identify the account by phone (preferred).", example: "+919876543210" }
 *               email: { type: string, format: email, description: "Alternative to phone, for admin accounts." }
 *               amount: { type: integer, description: "Positive integer credits to add" }
 *     responses:
 *       200:
 *         description: Updated wallet balance and the recorded transaction.
 *       400:
 *         description: Validation error.
 *       404:
 *         description: No user with that phone or email.
 */
router.post("/topup", seedTopup);

export default router;
