import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { listProviders } from "../controllers/providers.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/providers:
 *   get:
 *     summary: List all service providers with their rate and online status
 *     tags: [Providers]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: List of providers.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", requireAuth, listProviders);

export default router;
