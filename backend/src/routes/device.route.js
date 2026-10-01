import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { postDevice, deleteDevice } from "../controllers/device.controller.js";

const router = express.Router();

// Either phone role registers a device: users get chat/subscription/content pushes, creators
// get incoming calls, chat, new subscribers and withdrawal updates.
router.use(requireAuth);

/**
 * @swagger
 * /api/devices:
 *   post:
 *     summary: Register this device's push token
 *     description: >
 *       Idempotent on token — call it on every login, app start and FCM token refresh. A token
 *       already registered to a different account moves to the caller, so a phone that changes
 *       hands stops receiving the previous account's notifications. Every push is data-only;
 *       the app decides how to display it from `data.type` (call, call_ended, chat_message,
 *       new_subscriber, subscription_expiring, withdrawal_update, new_content, test).
 *     tags: [Devices]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, platform]
 *             properties:
 *               token: { type: string, description: FCM registration token }
 *               platform: { type: string, enum: [android, ios, ios_voip], description: "ios_voip is the PushKit token — it only ever receives incoming calls" }
 *     responses:
 *       200:
 *         description: The device row (token shown only as a preview).
 *       400:
 *         description: Missing token or unknown platform.
 *       401:
 *         description: Missing or invalid token.
 */
router.post("/", postDevice);

/**
 * @swagger
 * /api/devices/{token}:
 *   delete:
 *     summary: Unregister a push token (call on logout, BEFORE discarding the session)
 *     description: >
 *       Removes the token only if it belongs to the caller. Always 204, so a caller cannot
 *       probe whether a token exists on another account. URL-encode the token.
 *     tags: [Devices]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Unregistered (or was never registered to the caller).
 *       401:
 *         description: Missing or invalid token.
 */
router.delete("/:token", deleteDevice);

export default router;
