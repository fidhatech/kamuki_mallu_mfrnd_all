import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  getBonusSettingsHandler,
  getGrants,
  patchBonusSettingsHandler,
  postDeduct,
  postGrant,
  postPreviewGrant,
  postResumeGrant,
} from "../controllers/adminBonus.controller.js";

// A sibling router to admin.route.js (mounted at the same /admin prefix): free coins — the
// welcome bonus, grants, removals and their history.
const router = express.Router();
router.use(requireAuth, requireRole("admin"));

/**
 * @swagger
 * /api/admin/bonus/settings:
 *   get:
 *     summary: The welcome bonus every new account gets
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ signupBonus: { user, service_provider }, signupMessage, updatedAt } — 0 means off"
 *   patch:
 *     summary: Set the welcome bonus per role
 *     description: >
 *       Coins credited to every account created from now on (0 = off). A creator's coins are
 *       withdrawable, so a creator welcome bonus is real money. Audit logged as
 *       `admin_bonus_settings_change`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               signupBonus:
 *                 type: object
 *                 properties:
 *                   user: { type: integer, minimum: 0 }
 *                   service_provider: { type: integer, minimum: 0 }
 *               signupMessage: { type: string, maxLength: 200 }
 *     responses:
 *       200:
 *         description: The saved settings.
 *       400:
 *         description: A negative, fractional or oversized amount, or an empty body.
 */
router.get("/bonus/settings", getBonusSettingsHandler);
router.patch("/bonus/settings", patchBonusSettingsHandler);

/**
 * @swagger
 * /api/admin/bonus/preview:
 *   post:
 *     summary: How many accounts a grant would reach, and its total cost
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [target]
 *             properties:
 *               amount: { type: integer, minimum: 1 }
 *               target:
 *                 type: object
 *                 description: >
 *                   `{ mode: "users", userIds }` (1–500 picked accounts), `{ mode: "all", roles }`,
 *                   or `{ mode: "segment", roles, segment: { kind, days } }` where kind is
 *                   joined_within (days), never_topped_up, or no_spend_within (days).
 *     responses:
 *       200:
 *         description: "{ recipients, totalCredits }"
 *       400:
 *         description: An invalid target.
 */
router.post("/bonus/preview", postPreviewGrant);

/**
 * @swagger
 * /api/admin/bonus/grants:
 *   get:
 *     summary: Every grant and removal, newest first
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
 *         description: "{ grants: [...], nextCursor }"
 *   post:
 *     summary: Give coins to one account, a picked list, a whole role, or a segment
 *     description: >
 *       Every recipient gets `amount` coins with `message` on their ledger row and in a push.
 *       A picked list is paid before the response (201); a whole role or segment runs in the
 *       background (202) and the grant reports progress. Accounts created after the grant
 *       started are not included. Audit logged as `admin_coin_grant`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [target, amount]
 *             properties:
 *               amount: { type: integer, minimum: 1 }
 *               message: { type: string, maxLength: 200 }
 *               target: { type: object, description: "Same shape as /bonus/preview." }
 *     responses:
 *       201:
 *         description: The finished grant (picked list).
 *       202:
 *         description: The grant, running in the background.
 *       400:
 *         description: An invalid target or amount, or a target that matches nobody.
 */
router.get("/bonus/grants", getGrants);
router.post("/bonus/grants", postGrant);

/**
 * @swagger
 * /api/admin/bonus/grants/{id}/resume:
 *   post:
 *     summary: Resume a grant a restart cut short
 *     description: Accounts it already paid are skipped, so no one is paid twice.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       202:
 *         description: The grant, running again.
 *       409:
 *         description: The grant isn't interrupted.
 */
router.post("/bonus/grants/:id/resume", postResumeGrant);

/**
 * @swagger
 * /api/admin/bonus/deduct:
 *   post:
 *     summary: Take coins back from one account
 *     description: >
 *       Never below zero. The reason is required, shown on the account's ledger row and in a
 *       push. Audit logged as `admin_coin_deduct`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [userId, amount, reason]
 *             properties:
 *               userId: { type: string }
 *               amount: { type: integer, minimum: 1 }
 *               reason: { type: string, maxLength: 200 }
 *     responses:
 *       201:
 *         description: The recorded removal.
 *       400:
 *         description: A missing reason or bad amount.
 *       404:
 *         description: No such account.
 *       409:
 *         description: The account has fewer coins than that.
 */
router.post("/bonus/deduct", postDeduct);

export default router;
