import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  getCreators,
  getCreator,
  getCreatorContent,
} from "../controllers/creators.controller.js";

const router = express.Router();

router.use(requireAuth);

/**
 * @swagger
 * /api/creators:
 *   get:
 *     summary: Discovery feed — approved creators, filtered and sorted
 *     description: >
 *       Only approved creators appear, and anyone either party has blocked is removed in
 *       both directions. Cursor-paginated.
 *
 *
 *       On sorting: `sort=online` means "online creators only, most popular first". Presence
 *       lives in the server process's memory rather than the database, so it cannot be a
 *       stable pagination key — `?online=true` applies the same filter to any sort.
 *     tags: [Discovery]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [popular, new, price, online], default: popular }
 *       - in: query
 *         name: online
 *         schema: { type: boolean }
 *         description: Restrict to creators with a live socket connection.
 *       - in: query
 *         name: language
 *         schema: { type: string }
 *       - in: query
 *         name: category
 *         schema: { type: string }
 *       - in: query
 *         name: maxAudioRate
 *         schema: { type: number, minimum: 0 }
 *       - in: query
 *         name: hasContent
 *         schema: { type: boolean }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of creator cards and nextCursor.
 *       400:
 *         description: Unknown sort, or malformed cursor, limit or filter.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", getCreators);

/**
 * @swagger
 * /api/creators/{id}:
 *   get:
 *     summary: A creator's public profile, with the caller's access verdict per feature
 *     description: >
 *       `access` carries a verdict for audio, video, chat and content — each with
 *       `allowed`, a `reason`, what it `requires` (subscription or credits) and the `rate`.
 *       That is enough for the app to render every button's state and call to action
 *       without a second round trip. Photos are only served once a moderator has approved
 *       them, and only a derived `age` is exposed, never the date of birth.
 *     tags: [Discovery]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The public profile, access verdicts, current subscription, and a few content previews.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such creator, or they are not approved.
 */
router.get("/:id", getCreator);

/**
 * @swagger
 * /api/creators/{id}/content:
 *   get:
 *     summary: A creator's published content, each item carrying the caller's entitlement
 *     description: >
 *       Locked items come back with `entitled: false`, a reason, the price and the creator's
 *       preview image — never a media URL.
 *     tags: [Discovery]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of content and nextCursor.
 *       400:
 *         description: Malformed id, cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Either party has blocked the other.
 *       404:
 *         description: No such creator, or they are not approved.
 */
router.get("/:id/content", getCreatorContent);

export default router;
