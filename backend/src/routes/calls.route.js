import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { getCalls, getCallDetail } from "../controllers/calls.controller.js";

const router = express.Router();

// Both sides of a call use these endpoints — a user's outgoing history and a creator's
// received-call history are the same router, same shape as /api/chat/threads.
router.use(requireAuth);

/**
 * @swagger
 * /api/calls:
 *   get:
 *     summary: The caller's call history
 *     description: >
 *       Most recent first, cursor-paginated. Works for both sides: a user sees calls they
 *       placed, a creator sees calls they received. `creditsSpent` is derived
 *       (minutesBilled × ratePerMinute), not a separately stored figure.
 *     tags: [Calls]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: Opaque cursor from a previous response's nextCursor.
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of calls and nextCursor.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/", getCalls);

/**
 * @swagger
 * /api/calls/{id}:
 *   get:
 *     summary: One call's detail
 *     description: What it cost and how it ended. Visible to both participants.
 *     tags: [Calls]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The call.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such call, or the caller was not a participant.
 */
router.get("/:id", getCallDetail);

export default router;
