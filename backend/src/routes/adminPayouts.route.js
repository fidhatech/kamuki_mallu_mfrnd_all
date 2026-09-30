import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  getWithdrawalsAdmin,
  postSendWithdrawal,
  postMarkPaidWithdrawal,
  postRejectWithdrawal,
  postReconcileWithdrawal,
  getPayoutSettingsAdmin,
  patchPayoutSettingsAdmin,
  getPayoutPolicyAdmin,
  patchPayoutPolicyAdmin,
} from "../controllers/adminPayouts.controller.js";

const router = express.Router();

// A sibling router to admin.route.js (mounted at the same /admin prefix from routes/index.js)
// rather than added to that 1200+ line file — payouts are their own bounded concern with their
// own audit actions, same reasoning as splitting content/creators/bypass into their own route
// files instead of one giant admin router.
router.use(requireAuth, requireRole("admin"));

/**
 * @swagger
 * /api/admin/withdrawals:
 *   get:
 *     summary: Every withdrawal request, across every creator
 *     description: Cursor-paginated, optionally filtered by status. This is the payout queue.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [pending, processing, paid, rejected, failed, cancelled] }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of withdrawal requests and nextCursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/withdrawals", getWithdrawalsAdmin);

/**
 * @swagger
 * /api/admin/withdrawals/{id}/send:
 *   post:
 *     summary: Approve = send — moves a pending request to the provider (or to "processing" for manual)
 *     description: >
 *       There is no separate approve step; this single action is both. For the razorpayx
 *       provider it calls RazorpayX's payout API (idempotency-keyed on the request id) and
 *       moves the request to "processing". For manual it moves straight to "processing" —
 *       the admin still marks it paid by hand once the transfer is actually done.
 *       Audit logged as `admin_payout_send`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The updated request, status "processing".
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such request.
 *       409:
 *         description: Request is not "pending".
 *       502:
 *         description: The RazorpayX send request failed — the request remains "pending" and is retryable.
 */
router.post("/withdrawals/:id/send", postSendWithdrawal);

/**
 * @swagger
 * /api/admin/withdrawals/{id}/mark-paid:
 *   post:
 *     summary: "Manual-provider only: mark a sent request as actually paid"
 *     description: A manual payout has no provider callback — this is how its "processing" state ever resolves.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The updated request, status "paid".
 *       400:
 *         description: Malformed id, or the request's provider is not "manual".
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such request.
 *       409:
 *         description: Request is not "processing".
 */
router.post("/withdrawals/:id/mark-paid", postMarkPaidWithdrawal);

/**
 * @swagger
 * /api/admin/withdrawals/{id}/reject:
 *   post:
 *     summary: Decline a pending request and return the held credits
 *     description: Only valid pre-send ("pending"). A post-send decline from RazorpayX lands as "failed" instead. Audit logged as `admin_payout_reject`.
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
 *         description: The updated request, status "rejected".
 *       400:
 *         description: Malformed id, or an empty reason.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such request.
 *       409:
 *         description: Request is not "pending".
 */
router.post("/withdrawals/:id/reject", postRejectWithdrawal);

/**
 * @swagger
 * /api/admin/withdrawals/{id}/reconcile:
 *   post:
 *     summary: "razorpayx only: poll RazorpayX for a stuck 'processing' request's real status"
 *     description: >
 *       The webhook-never-arrives escape hatch — fetches the payout directly from RazorpayX
 *       and applies the same idempotent terminal-outcome transition the webhook uses. A no-op
 *       if RazorpayX still reports it in-flight. Audit logged as `admin_payout_reconcile`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The request, possibly now settled.
 *       400:
 *         description: Malformed id, or the request's provider is not "razorpayx".
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such request.
 *       409:
 *         description: Request is not "processing", or has no provider payout id yet.
 *       502:
 *         description: The RazorpayX fetch request failed.
 */
router.post("/withdrawals/:id/reconcile", postReconcileWithdrawal);

/**
 * @swagger
 * /api/admin/payout-settings:
 *   get:
 *     summary: Which payout provider is active
 *     description: manual has no test/live split — RazorpayX Fund Account Validation has no sandbox equivalent, so manual itself is the safe default.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ provider, availableProviders }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *   patch:
 *     summary: Switch the active payout provider
 *     description: Refuses (422) to switch into razorpayx if it isn't configured. Audit logged as `admin_payout_provider_change`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [provider]
 *             properties:
 *               provider: { type: string, enum: [manual, razorpayx] }
 *     responses:
 *       200:
 *         description: "{ provider }"
 *       400:
 *         description: Missing or unknown provider.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       422:
 *         description: That provider isn't configured.
 */
router.get("/payout-settings", getPayoutSettingsAdmin);
router.patch("/payout-settings", patchPayoutSettingsAdmin);

/**
 * @swagger
 * /api/admin/payout-policy:
 *   get:
 *     summary: The withdrawal policy (minimum, conversion rate, fee)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ minimumCredits, creditToMinor, currency, feePercent }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *   patch:
 *     summary: Update the withdrawal policy
 *     description: >
 *       Takes effect immediately, no redeploy. Audit logged as `admin_payout_policy_change`.
 *       `creditToMinor` is what a creator is paid per coin on withdrawal — separate from what
 *       users pay for a coin (`PATCH /api/admin/coins`).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               minimumCredits: { type: integer, minimum: 0 }
 *               creditToMinor: { type: integer, minimum: 0 }
 *               feePercent: { type: number, minimum: 0, maximum: 100, description: "Percent of each withdrawal's value, up to two decimals" }
 *     responses:
 *       200:
 *         description: The updated policy.
 *       400:
 *         description: A negative or fractional value.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/payout-policy", getPayoutPolicyAdmin);
router.patch("/payout-policy", patchPayoutPolicyAdmin);

export default router;
