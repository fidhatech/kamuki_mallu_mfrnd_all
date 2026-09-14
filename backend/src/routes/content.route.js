import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  postContent,
  getOneContent,
  patchContent,
  removeContent,
  postUnlock,
  getContentFeed,
} from "../controllers/content.controller.js";

const router = express.Router();

router.use(requireAuth);

/**
 * @swagger
 * /api/content/feed:
 *   get:
 *     summary: The user's home feed — published posts from the creators they subscribe to
 *     description: >
 *       Newest first, cursor-paginated. Every item carries its own `entitled` flag and
 *       `reason`, so a locked paid post can be rendered inline with its preview and price
 *       instead of needing a second request per item.
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of content and nextCursor. Empty for a user with no subscriptions.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 */
// Declared before /:id, or "feed" would be read as a content id.
router.get("/feed", getContentFeed);

/**
 * @swagger
 * /api/content:
 *   post:
 *     summary: Publish a post (creator)
 *     description: >
 *       **Published immediately.** Moderation is reactive: an admin can take a post down
 *       afterwards, but nothing waits for review. Every media id must be a confirmed
 *       `content` upload owned by the caller.
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [mediaIds]
 *             properties:
 *               caption: { type: string, maxLength: 2000 }
 *               mediaIds:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 10
 *                 items: { type: string }
 *               previewMediaId:
 *                 type: string
 *                 description: Teaser shown to viewers who are not entitled. Without one, a locked post renders empty.
 *               visibility: { type: string, enum: [public, subscribers, paid], default: public }
 *               priceCredits: { type: integer, minimum: 1, description: Required when visibility is paid. }
 *               unlockMode:
 *                 type: string
 *                 enum: [permanent, timed]
 *                 default: permanent
 *                 description: The creator's choice, per item.
 *               unlockDurationHours: { type: integer, minimum: 1, description: Required when unlockMode is timed. }
 *     responses:
 *       201:
 *         description: The created post, live.
 *       400:
 *         description: Validation error, or a media id that is not a confirmed upload.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider, or does not own the referenced media.
 */
router.post("/", requireRole("service_provider"), postContent);

/**
 * @swagger
 * /api/content/{id}:
 *   get:
 *     summary: One post, with media URLs only if the caller is entitled
 *     description: >
 *       A non-entitled viewer never receives a media URL, not even a broken one — they get
 *       `entitled: false`, a `reason` (`subscription_required` or `unlock_required`), the
 *       price, and the creator's preview image if there is one. The creator always sees
 *       their own post in full, approved or not.
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The post as this caller is allowed to see it.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such post — missing, deleted, taken down, or its creator is suspended.
 */
router.get("/:id", getOneContent);

/**
 * @swagger
 * /api/content/{id}:
 *   patch:
 *     summary: Edit a post's caption, visibility or price (creator)
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               caption: { type: string, maxLength: 2000 }
 *               visibility: { type: string, enum: [public, subscribers, paid] }
 *               priceCredits: { type: integer, minimum: 1 }
 *               unlockMode: { type: string, enum: [permanent, timed] }
 *               unlockDurationHours: { type: integer, minimum: 1 }
 *     responses:
 *       200:
 *         description: The updated post. Unlocks already sold keep the price they were bought at.
 *       400:
 *         description: Validation error — for example making a post paid without a price.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *       404:
 *         description: No such post, or it belongs to another creator.
 */
router.patch("/:id", requireRole("service_provider"), patchContent);

/**
 * @swagger
 * /api/content/{id}:
 *   delete:
 *     summary: Soft delete a post (creator)
 *     description: The row is kept so existing unlocks stay auditable; the post stops being served immediately.
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Deleted.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *       404:
 *         description: No such post, or it belongs to another creator.
 */
router.delete("/:id", requireRole("service_provider"), removeContent);

/**
 * @swagger
 * /api/content/{id}/unlock:
 *   post:
 *     summary: Pay to unlock a paid post
 *     description: >
 *       Debits the user and credits the creator in one transaction. Idempotent — unlocking
 *       something already owned returns 200 and charges nothing. A lapsed timed unlock is
 *       re-purchased by updating the existing row, so a user never accumulates duplicate
 *       receipts for the same post.
 *     tags: [Content]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Already unlocked — nothing was charged.
 *       201:
 *         description: Unlocked and charged; the post is returned in full.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       402:
 *         description: Wallet cannot cover the price — route the user to top-up.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such post, or it is not published.
 *       409:
 *         description: This post is not sold individually.
 */
router.post("/:id/unlock", requireRole("user"), postUnlock);

export default router;
