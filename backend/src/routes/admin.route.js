import express from "express";
import {
  listBypassNumbers,
  createBypassNumber,
  updateBypassNumber,
  deleteBypassNumber,
  listAuditLogs,
  getPendingCreators,
  postApproveCreator,
  postRejectCreator,
  getPendingContent,
  postApproveContent,
  postRejectContent,
  getStats,
} from "../controllers/admin.controller.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";

const router = express.Router();

// Every route below is admin-only. Applied once at the router level so a new endpoint
// cannot accidentally ship unprotected.
router.use(requireAuth, requireRole("admin"));

/**
 * @swagger
 * /api/admin/bypass-numbers:
 *   get:
 *     summary: List all bypass numbers
 *     description: >
 *       Bypass numbers accept a fixed OTP with no message sent — intended for app-store
 *       review accounts and demos. Codes are returned in plaintext by design, since an admin
 *       has to hand them to a reviewer. `bypassEnabled` reflects the global BYPASS_ENABLED
 *       kill switch: when false, every entry is inert regardless of its own isActive flag.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: All bypass entries, newest first.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 bypassEnabled: { type: boolean }
 *                 bypassNumbers:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       phone: { type: string, example: "+917869088589" }
 *                       code: { type: string, example: "123456" }
 *                       role: { type: string, enum: [user, service_provider] }
 *                       name: { type: string }
 *                       note: { type: string, nullable: true }
 *                       isActive: { type: boolean }
 *                       expiresAt: { type: string, format: date-time, nullable: true }
 *       401:
 *         description: Not authenticated.
 *       403:
 *         description: Authenticated but not an admin.
 */
router.get("/bypass-numbers", listBypassNumbers);

/**
 * @swagger
 * /api/admin/bypass-numbers:
 *   post:
 *     summary: Create a bypass number
 *     description: >
 *       `role` and `name` are used to auto-create the account the first time the number logs
 *       in, so a reviewer lands directly in the right role without a signup form.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [phone, code, role, name]
 *             properties:
 *               phone: { type: string, example: "+917869088589" }
 *               code: { type: string, description: 4-8 digits., example: "123456" }
 *               role: { type: string, enum: [user, service_provider] }
 *               name: { type: string, example: "Play Store Reviewer" }
 *               note: { type: string, example: "Sept 2026 build review" }
 *               isActive: { type: boolean, default: true }
 *               expiresAt: { type: string, format: date-time, nullable: true }
 *     responses:
 *       201:
 *         description: Created.
 *       400:
 *         description: Missing fields, bad role, or code is not 4-8 digits.
 *       403:
 *         description: Not an admin.
 *       409:
 *         description: A bypass entry already exists for this number.
 */
router.post("/bypass-numbers", createBypassNumber);

/**
 * @swagger
 * /api/admin/bypass-numbers/{id}:
 *   patch:
 *     summary: Update a bypass number
 *     description: >
 *       The phone number itself is immutable — editing it would silently repoint an approved
 *       reviewer account at a different number. Delete and recreate instead.
 *     tags: [Admin]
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
 *               code: { type: string }
 *               role: { type: string, enum: [user, service_provider] }
 *               name: { type: string }
 *               note: { type: string }
 *               isActive: { type: boolean }
 *               expiresAt: { type: string, format: date-time, nullable: true }
 *     responses:
 *       200:
 *         description: Updated.
 *       400:
 *         description: Invalid field value.
 *       403:
 *         description: Not an admin.
 *       404:
 *         description: No such entry.
 */
router.patch("/bypass-numbers/:id", updateBypassNumber);

/**
 * @swagger
 * /api/admin/bypass-numbers/{id}:
 *   delete:
 *     summary: Delete a bypass number
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Deleted.
 *       403:
 *         description: Not an admin.
 *       404:
 *         description: No such entry.
 */
router.delete("/bypass-numbers/:id", deleteBypassNumber);

/**
 * @swagger
 * /api/admin/audit-logs:
 *   get:
 *     summary: Recent authentication audit events
 *     description: Every bypass login and every admin mutation of the bypass registry.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: action
 *         schema:
 *           type: string
 *           enum: [bypass_login, bypass_created, bypass_updated, bypass_deleted, admin_login, admin_bootstrapped]
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50, maximum: 200 }
 *     responses:
 *       200:
 *         description: Audit rows, newest first.
 *       403:
 *         description: Not an admin.
 */
router.get("/audit-logs", listAuditLogs);

/**
 * @swagger
 * /api/admin/creators/pending:
 *   get:
 *     summary: The creator verification queue
 *     description: >
 *       Creators who have submitted a voice sample and are waiting for review. Fetch each
 *       one's voiceSampleId through /api/media/{id}/view-url to listen before deciding.
 *     tags: [Admin]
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
 *         description: One page of pending creators and nextCursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/creators/pending", getPendingCreators);

/**
 * @swagger
 * /api/admin/creators/{id}/approve:
 *   post:
 *     summary: Approve a creator
 *     description: >
 *       Makes them discoverable and callable. Also clears their profile photo, cover photo
 *       and voice sample for public viewing — without that, moderation deadlocks, because
 *       media uploads as `pending` and nothing else would ever move it.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, description: The creator's user id. }
 *     responses:
 *       200:
 *         description: The updated creator.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.post("/creators/:id/approve", postApproveCreator);

/**
 * @swagger
 * /api/admin/creators/{id}/reject:
 *   post:
 *     summary: Reject a creator, with a reason
 *     description: >
 *       The reason is required and is shown to the creator — a rejection with no reason
 *       gives them nothing to fix and guarantees a resubmission of the same thing. They can
 *       resubmit a new voice sample, which returns them to `pending`.
 *     tags: [Admin]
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
 *             required: [reason]
 *             properties:
 *               reason: { type: string }
 *     responses:
 *       200:
 *         description: The updated creator.
 *       400:
 *         description: Malformed id, or a missing reason.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.post("/creators/:id/reject", postRejectCreator);

/**
 * @swagger
 * /api/admin/content/pending:
 *   get:
 *     summary: The content moderation queue
 *     tags: [Admin]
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
 *         description: One page of pending posts and nextCursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/content/pending", getPendingContent);

/**
 * @swagger
 * /api/admin/content/{id}/approve:
 *   post:
 *     summary: Approve a post and publish it
 *     description: >
 *       Sets publishedAt once, on first approval — re-approving a post that was already live
 *       must not reorder it in everyone's feed. Also clears the post's media for viewing.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The published post.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such post.
 */
router.post("/content/:id/approve", postApproveContent);

/**
 * @swagger
 * /api/admin/content/{id}/reject:
 *   post:
 *     summary: Reject a post, with a reason
 *     tags: [Admin]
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
 *             required: [reason]
 *             properties:
 *               reason: { type: string }
 *     responses:
 *       200:
 *         description: The rejected post, unpublished.
 *       400:
 *         description: Malformed id, or a missing reason.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such post.
 */
router.post("/content/:id/reject", postRejectContent);

/**
 * @swagger
 * /api/admin/stats:
 *   get:
 *     summary: Platform totals
 *     description: >
 *       Counts plus credits in circulation and gross credits paid to creators by stream.
 *       That is spend, not revenue — there is no real money in the system yet.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Platform statistics.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/stats", getStats);

export default router;
