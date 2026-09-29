import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import { getCalls, getCallDetail, postRejectCall } from "../controllers/calls.controller.js";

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

/**
 * @swagger
 * /api/calls/{id}/reject:
 *   post:
 *     summary: Decline a ringing call without a socket
 *     description: >
 *       What the Decline button on an incoming-call notification calls — the app may not be
 *       running, so there is no socket to send `call:reject` on. Same effect: the caller gets
 *       `call:rejected`, the call is recorded as rejected, and every other device of the
 *       creator stops ringing.
 *     tags: [Calls]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       204:
 *         description: Declined.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No call with that id is ringing for the caller (already answered, missed, cancelled, or not theirs).
 */
router.post("/:id/reject", postRejectCall);

export default router;
