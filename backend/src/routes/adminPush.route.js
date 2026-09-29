import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  getPushStatus,
  getPushLog,
  getUserDevices,
  deleteDeviceAdmin,
  postTestPush,
} from "../controllers/adminPush.controller.js";

const router = express.Router();

// Sibling of admin.route.js at the same /admin prefix — push is its own bounded concern, same
// reasoning as adminPayouts.route.js.
router.use(requireAuth, requireRole("admin"));

/**
 * @swagger
 * /api/admin/push/status:
 *   get:
 *     summary: Push configuration, device counts and the last 7 days of sends
 *     description: >
 *       `configured: false` means the FIREBASE_* credentials are not set — no push leaves the
 *       server, and calls/chat only reach a user whose app is already open.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ configured, provider, projectId, devices, last7Days }"
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/push/status", getPushStatus);

/**
 * @swagger
 * /api/admin/push/log:
 *   get:
 *     summary: Recent push sends, newest first (kept 30 days)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: type
 *         schema: { type: string, enum: [call, call_ended, chat_message, new_subscriber, subscription_expiring, withdrawal_update, new_content, test] }
 *       - in: query
 *         name: userId
 *         schema: { type: string }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: "{ entries, nextCursor }"
 *       400:
 *         description: Unknown type, malformed userId or cursor.
 */
router.get("/push/log", getPushLog);

/**
 * @swagger
 * /api/admin/push/test:
 *   post:
 *     summary: Send a test notification to every device of one account
 *     description: Awaited — the response says whether FCM accepted it and how many tokens were pruned.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userId]
 *             properties:
 *               userId: { type: string }
 *               title: { type: string, maxLength: 80 }
 *               body: { type: string, maxLength: 240 }
 *     responses:
 *       200:
 *         description: "{ outcome: sent|no_devices|unconfigured, tokenCount, successCount?, failureCount?, prunedCount? }"
 *       404:
 *         description: No such user.
 *       502:
 *         description: FCM rejected the request outright.
 */
router.post("/push/test", postTestPush);

/**
 * @swagger
 * /api/admin/users/{id}/devices:
 *   get:
 *     summary: Push devices registered to one account
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: "{ devices: [{ id, platform, tokenPreview, lastSeenAt, createdAt }] }"
 */
router.get("/users/:id/devices", getUserDevices);

/**
 * @swagger
 * /api/admin/devices/{id}:
 *   delete:
 *     summary: Remove one registered device (e.g. a lost phone)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Removed.
 *       404:
 *         description: No such device.
 */
router.delete("/devices/:id", deleteDeviceAdmin);

export default router;
