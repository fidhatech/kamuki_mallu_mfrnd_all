import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  postSubscription,
  getSubscriptions,
  getOneSubscription,
  postCancel,
  postRenew,
} from "../controllers/subscription.controller.js";

const router = express.Router();

// Subscriptions are bought by users, from their wallet. A creator's own view of who
// subscribes to them is GET /api/provider/me/subscribers.
router.use(requireAuth, requireRole("user"));

/**
 * @swagger
 * /api/subscriptions:
 *   post:
 *     summary: Subscribe to a creator for one weekly period
 *     description: >
 *       Debits the caller's wallet and credits the creator in a single transaction. The price
 *       is snapshotted, so a later price change never alters what was bought. A creator whose
 *       weekly price is 0 can be subscribed to for free, with no wallet movement at all.
 *     tags: [Subscriptions]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [creatorId]
 *             properties:
 *               creatorId: { type: string }
 *     responses:
 *       201:
 *         description: The new subscription.
 *       400:
 *         description: Missing or malformed creatorId, or subscribing to yourself.
 *       401:
 *         description: Missing or invalid token.
 *       402:
 *         description: Wallet cannot cover the subscription price — route the user to top-up.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such creator, or the creator is not approved.
 *       409:
 *         description: An active subscription to this creator already exists.
 */
router.post("/", postSubscription);

/**
 * @swagger
 * /api/subscriptions:
 *   get:
 *     summary: The caller's subscriptions
 *     description: >
 *       Newest first, cursor-paginated. Each row carries `active`, which is the answer the
 *       app actually needs — `status` alone is not, because a cancelled subscription still
 *       grants access until its period ends and an `active` one may already have lapsed.
 *     tags: [Subscriptions]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [active] }
 *         description: Restrict to subscriptions that currently grant access.
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of subscriptions and nextCursor.
 *       400:
 *         description: Malformed cursor, limit or status.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", getSubscriptions);

/**
 * @swagger
 * /api/subscriptions/{id}:
 *   get:
 *     summary: One subscription
 *     tags: [Subscriptions]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The subscription.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such subscription, or it belongs to someone else.
 */
router.get("/:id", getOneSubscription);

/**
 * @swagger
 * /api/subscriptions/{id}/cancel:
 *   post:
 *     summary: Cancel a subscription
 *     description: >
 *       Stops it renewing. There is no refund and no immediate loss of access — the
 *       subscription keeps working until `expiresAt`. Idempotent.
 *     tags: [Subscriptions]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The cancelled subscription, still `active` until expiresAt.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such subscription, or it belongs to someone else.
 *       409:
 *         description: The subscription has already ended.
 */
router.post("/:id/cancel", postCancel);

/**
 * @swagger
 * /api/subscriptions/{id}/renew:
 *   post:
 *     summary: Manually renew a subscription for another period
 *     description: >
 *       Charges today's price, not the original snapshot — a renewal is a fresh purchase.
 *       Renewing early extends from the current expiry so no paid-for days are lost;
 *       renewing a lapsed subscription restarts it from now.
 *     tags: [Subscriptions]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The renewed subscription.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       402:
 *         description: Wallet cannot cover the renewal — nothing was changed.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such subscription, or the creator is no longer approved.
 */
router.post("/:id/renew", postRenew);

export default router;
