import express from "express";
import { handleWebhook } from "../services/payoutService.js";

const router = express.Router();

/**
 * @swagger
 * /api/webhooks/razorpayx/payouts:
 *   post:
 *     summary: RazorpayX payout status callback
 *     description: >
 *       Unauthenticated by design — the caller is RazorpayX, not a user. Authenticity is an
 *       HMAC signature over the raw request body (`X-Razorpay-Signature`, checked against
 *       `RAZORPAYX_WEBHOOK_SECRET`), verified inside `payout/providers/razorpayx.js` before
 *       anything is looked up.
 *
 *
 *       Idempotent: the wallet refund and the status transition happen together inside the
 *       same conditional update that moves a request out of "processing", so a webhook
 *       replayed any number of times, even simultaneously, resolves exactly once. An event for
 *       a payout id this system has no record of is acknowledged without error, so RazorpayX
 *       does not retry it forever.
 *     tags: [Webhooks]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: Whether this callback moved a request into a terminal state.
 *       400:
 *         description: Missing/invalid signature, or malformed body.
 *       503:
 *         description: The razorpayx provider or its webhook secret is not configured.
 */
router.post("/razorpayx/payouts", async (req, res) => {
  const result = await handleWebhook(req.body, { rawBody: req.rawBody, headers: req.headers });
  res.status(200).json({ ok: true, credited: result.credited });
});

export default router;
