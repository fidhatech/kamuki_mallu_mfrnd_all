import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { getTurnCredentials } from "../controllers/turn.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/turn-credentials:
 *   get:
 *     summary: Get ephemeral STUN/TURN ICE server credentials for WebRTC
 *     tags: [Calling]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: ICE server configuration with a time-limited TURN credential.
 *       401:
 *         description: Missing or invalid token.
 *       500:
 *         description: TURN_SECRET not configured on the server.
 */
router.get("/", requireAuth, getTurnCredentials);

export default router;
