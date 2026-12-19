import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  postThread,
  getThreads,
  getThreadMessages,
  postThreadRead,
  postThreadMessage,
  getChatSession,
} from "../controllers/chat.controller.js";

const router = express.Router();

// REST carries history and the inbox; the socket carries live traffic. Both sides of a
// thread use these endpoints — a creator's inbox is the same endpoint as a user's.
router.use(requireAuth);

/**
 * @swagger
 * /api/chat/threads:
 *   get:
 *     summary: The caller's chat inbox
 *     description: >
 *       Most recently active first, cursor-paginated. Works for both sides: a user sees
 *       their creators, a creator sees their users. `unreadCount` is already scoped to the
 *       caller's side of the thread.
 *     tags: [Chat]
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
 *         description: One page of threads and nextCursor.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 */
router.get("/threads", getThreads);

/**
 * @swagger
 * /api/chat/threads:
 *   post:
 *     summary: Open the thread with a creator, or fetch the existing one
 *     description: >
 *       Idempotent — there is exactly one thread per (user, creator) pair. Only checks that
 *       the creator is reachable (approved, not blocked), NOT that the user can afford to
 *       talk: reading history must keep working with an empty wallet. Affordability is
 *       decided when a session starts.
 *     tags: [Chat]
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
 *       200:
 *         description: The thread, new or existing.
 *       400:
 *         description: Missing or malformed creatorId.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a user, or either party has blocked the other.
 *       404:
 *         description: No such creator, or they are not approved.
 */
router.post("/threads", requireRole("user"), postThread);

/**
 * @swagger
 * /api/chat/threads/{id}/messages:
 *   get:
 *     summary: One thread's message history
 *     description: >
 *       Newest first, cursor-paginated — a chat screen loads the bottom of the transcript
 *       and pages backwards. A message whose chat attachment has passed its 24h expiry comes
 *       back with `mediaExpired: true` and no URL; it stays in the transcript.
 *     tags: [Chat]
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
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 30 }
 *     responses:
 *       200:
 *         description: One page of messages and nextCursor.
 *       400:
 *         description: Malformed id, cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such thread, or the caller is not a participant.
 */
router.get("/threads/:id/messages", getThreadMessages);

/**
 * @swagger
 * /api/chat/threads/{id}/read:
 *   post:
 *     summary: Mark the other side's messages as read
 *     description: >
 *       Pass `upToMessageId` to mark only as far as the client actually rendered. The unread
 *       counter is recounted rather than zeroed, so a message that arrived after that point
 *       still shows as unread.
 *     tags: [Chat]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               upToMessageId: { type: string }
 *     responses:
 *       200:
 *         description: The thread's remaining unread count for this caller.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such thread, or the caller is not a participant.
 */
router.post("/threads/:id/read", postThreadRead);

/**
 * @swagger
 * /api/chat/threads/{id}/messages:
 *   post:
 *     summary: Send a message without a socket
 *     description: >
 *       What an inline reply typed into a notification calls. Same rules as
 *       `chat:message:send` — the access check on every message, and a paid chat still needs a
 *       live billed session (409 otherwise; a creator can always reply inside the session the
 *       user is paying for). The peer receives it over their socket and by push as usual.
 *       Idempotent on `clientMessageId`.
 *     tags: [Chat]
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
 *             required: [body]
 *             properties:
 *               body: { type: string }
 *               clientMessageId: { type: string }
 *     responses:
 *       201:
 *         description: "{ messageId, clientMessageId, createdAt, duplicate: false }"
 *       200:
 *         description: A retry of a message already sent — the original, with duplicate true.
 *       400:
 *         description: Empty or invalid message.
 *       402:
 *         description: Wallet can't cover a minute of this chat.
 *       403:
 *         description: Blocked, creator unavailable, or a subscription is required.
 *       404:
 *         description: No such thread, or the caller is not in it.
 *       409:
 *         description: Paid chat with no live session — open the app to start one.
 */
router.post("/threads/:id/messages", postThreadMessage);

/**
 * @swagger
 * /api/chat/sessions/{id}:
 *   get:
 *     summary: One billed chat session
 *     description: What was charged and why it ended. Visible to both participants.
 *     tags: [Chat]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The session, its billed minutes and its end reason.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       404:
 *         description: No such session, or the caller was not a participant.
 */
router.get("/sessions/:id", getChatSession);

export default router;
