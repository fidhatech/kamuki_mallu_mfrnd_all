import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  getNotifications,
  getUnreadCount,
  postRead,
  postReadAll,
} from "../controllers/notification.controller.js";

const router = express.Router();

router.use(requireAuth);

/**
 * @swagger
 * /api/notifications:
 *   get:
 *     summary: The signed-in account's notification list, newest first
 *     description: >
 *       Missed calls, new subscribers, subscriptions ending, withdrawals, new posts, coin grants
 *       and payments — everything pushed to this account except chat messages and call rings.
 *       Recorded even when push is off. `data` carries the ids the app deep-links with, the same
 *       keys as the push. Kept for 90 days.
 *     tags: [Notifications]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: cursor, schema: { type: string } }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 100, default: 20 } }
 *     responses:
 *       200:
 *         description: A page of notifications, the next cursor (null at the end) and the unread count.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 notifications:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       type: { type: string, enum: [call_ended, new_subscriber, subscription_expiring, withdrawal_update, new_content, coins_granted, coins_deducted, payment_update, test] }
 *                       title: { type: string }
 *                       body: { type: string }
 *                       data: { type: object, additionalProperties: { type: string } }
 *                       read: { type: boolean }
 *                       createdAt: { type: string, format: date-time }
 *                 nextCursor: { type: string, nullable: true }
 *                 unreadCount: { type: integer }
 */
router.get("/", getNotifications);

/**
 * @swagger
 * /api/notifications/unread-count:
 *   get:
 *     summary: How many notifications are unread (the Profile badge)
 *     tags: [Notifications]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "{ unreadCount }" }
 */
router.get("/unread-count", getUnreadCount);

/**
 * @swagger
 * /api/notifications/read-all:
 *   post:
 *     summary: Mark every notification read
 *     tags: [Notifications]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "{ updated, unreadCount: 0 }" }
 */
router.post("/read-all", postReadAll);

/**
 * @swagger
 * /api/notifications/{id}/read:
 *   post:
 *     summary: Mark one notification read (idempotent)
 *     tags: [Notifications]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: "{ notification, unreadCount }" }
 *       404: { description: Not found, or not this account's. }
 */
router.post("/:id/read", postRead);

export default router;
