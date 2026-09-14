import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { postBlock, getBlocks, deleteBlock } from "../controllers/block.controller.js";

const router = express.Router();

// Both roles block: a user blocks a creator, a creator blocks a user. A block hard-fails
// chat, calls, subscription purchase and discovery in BOTH directions.
router.use(requireAuth);

/**
 * @swagger
 * /api/blocks:
 *   post:
 *     summary: Block another account
 *     description: >
 *       Takes effect immediately and symmetrically: neither party can call, chat, subscribe
 *       to, or see the other, regardless of who blocked whom. Idempotent — blocking someone
 *       already blocked returns 200 and changes nothing.
 *     tags: [Blocking]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [blockedId]
 *             properties:
 *               blockedId: { type: string }
 *               reason: { type: string, maxLength: 500 }
 *     responses:
 *       200:
 *         description: Already blocked — nothing changed.
 *       201:
 *         description: The new block.
 *       400:
 *         description: Missing or malformed blockedId, blocking yourself, or an over-long reason.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such account.
 */
router.post("/", postBlock);

/**
 * @swagger
 * /api/blocks:
 *   get:
 *     summary: Accounts the caller has blocked
 *     description: >
 *       Only blocks the caller created. Blocks made *against* the caller are deliberately
 *       not listed — telling someone they have been blocked is itself a safety problem.
 *     tags: [Blocking]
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
 *         description: One page of blocks and nextCursor.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", getBlocks);

/**
 * @swagger
 * /api/blocks/{id}:
 *   delete:
 *     summary: Unblock
 *     tags: [Blocking]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Unblocked.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such block, or it belongs to someone else.
 */
router.delete("/:id", deleteBlock);

export default router;
