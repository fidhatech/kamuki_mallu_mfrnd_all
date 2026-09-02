import express from "express";
import {
  listBypassNumbers,
  createBypassNumber,
  updateBypassNumber,
  deleteBypassNumber,
  listAuditLogs,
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

export default router;
