import express from "express";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import {
  getMe,
  patchMe,
  patchPricing,
  patchPricingSchedule,
  patchAccess,
  patchAvailability,
  postCompleteOnboarding,
  postVerification,
  getMyEarnings,
  getMySubscribers,
  setRate,
  getWithdrawalPolicy,
  getPayoutMethods,
  postPayoutMethod,
  postWithdrawal,
  getWithdrawals,
} from "../controllers/provider.controller.js";

const router = express.Router();

// Every route here is the creator's own console. Nothing on this router is readable by a
// user — the public view of a creator is /api/creators/:id.
router.use(requireAuth, requireRole("service_provider"));

/**
 * @swagger
 * /api/provider/me:
 *   get:
 *     summary: The authenticated creator's own full profile
 *     description: >
 *       Includes everything the creator may see about themselves — date of birth,
 *       verification state and the reason if they have been suspended. The public view of the
 *       same creator is `GET /api/creators/{id}`, which exposes only a derived age and
 *       approved media.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: The creator's profile, pricing, access rules, availability, verification and stats.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me", getMe);

/**
 * @swagger
 * /api/provider/me:
 *   patch:
 *     summary: Update the creator's identity fields
 *     description: >
 *       Every field is optional; omitted fields are left unchanged. A photo id must be a
 *       confirmed upload of the matching kind owned by this creator — approval by a
 *       moderator gates who can *view* it, not whether it can be attached.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               displayName: { type: string, maxLength: 80 }
 *               bio: { type: string, maxLength: 500 }
 *               gender: { type: string, enum: [female, male, other] }
 *               dateOfBirth: { type: string, format: date, description: "Must be 18 or older. Only a derived age is ever exposed publicly." }
 *               languages: { type: array, items: { type: string } }
 *               categories: { type: array, items: { type: string } }
 *               profilePhotoId: { type: string }
 *               coverPhotoId: { type: string }
 *     responses:
 *       200:
 *         description: The updated profile.
 *       400:
 *         description: Validation error, or a media row of the wrong kind / unconfirmed upload.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider, or does not own the referenced media.
 */
router.patch("/me", patchMe);

/**
 * @swagger
 * /api/provider/me/pricing:
 *   patch:
 *     summary: Set the creator's four prices
 *     description: >
 *       All prices are whole credits per minute (or per week for the subscription). `0`
 *       means the feature is free — a free chat runs with no billed session at all.
 *       Fractional prices are rejected: credits are integers and a fractional rate would
 *       fail at billing time, not at save time.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Provide at least one; omitted prices are left unchanged.
 *             properties:
 *               audioPerMinute: { type: integer, minimum: 0 }
 *               videoPerMinute: { type: integer, minimum: 0 }
 *               chatPerMinute: { type: integer, minimum: 0 }
 *               subscriptionWeekly: { type: integer, minimum: 0 }
 *     responses:
 *       200:
 *         description: The updated profile.
 *       400:
 *         description: A price was negative, fractional, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/me/pricing", patchPricing);

/**
 * @swagger
 * /api/provider/me/pricing-schedule:
 *   patch:
 *     summary: Set time-of-day pricing slots
 *     description: >
 *       Same schedule every day (UTC minute-of-day, 0-1439 start / 1-1440 end). A slot only
 *       needs to set the streams it overrides — anything a slot doesn't set, or any minute not
 *       covered by any slot, uses the creator's flat pricing from `PATCH /me/pricing` as the
 *       base rate. Slots must not overlap (adjacency is fine). `timeSlots: []` clears the
 *       schedule back to flat pricing only. This does not affect `subscriptionWeekly`, which is
 *       never time-sliced.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [timeSlots]
 *             properties:
 *               timeSlots:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [startMinute, endMinute]
 *                   properties:
 *                     startMinute: { type: integer, minimum: 0, maximum: 1439 }
 *                     endMinute: { type: integer, minimum: 1, maximum: 1440 }
 *                     audioPerMinute: { type: integer, minimum: 0 }
 *                     videoPerMinute: { type: integer, minimum: 0 }
 *                     chatPerMinute: { type: integer, minimum: 0 }
 *     responses:
 *       200:
 *         description: The updated profile, including the normalized (sorted) timeSlots.
 *       400:
 *         description: Missing timeSlots, an invalid slot, or an overlapping schedule.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/me/pricing-schedule", patchPricingSchedule);

/**
 * @swagger
 * /api/provider/me/access:
 *   patch:
 *     summary: Set which features are open to anyone and which need a subscription
 *     description: >
 *       Per feature, independently. `open` means anyone with enough balance may use it;
 *       `subscribers_only` means an active subscription is required first. This is the
 *       creator's own decision and is enforced centrally by accessService on both REST
 *       and socket paths.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               audio: { type: string, enum: [open, subscribers_only] }
 *               video: { type: string, enum: [open, subscribers_only] }
 *               chat: { type: string, enum: [open, subscribers_only] }
 *     responses:
 *       200:
 *         description: The updated profile.
 *       400:
 *         description: Unknown access mode, or empty body.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/me/access", patchAccess);

/**
 * @swagger
 * /api/provider/me/availability:
 *   patch:
 *     summary: Toggle whether the creator is currently accepting calls and chats
 *     description: >
 *       Distinct from socket presence. A creator can be online in the app but not accepting
 *       calls; turning a flag off makes accessService answer `creator_unavailable`.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               acceptingAudioCalls: { type: boolean, description: "Voice calls. Precise; wins over acceptingCalls." }
 *               acceptingVideoCalls: { type: boolean, description: "Video calls. Precise; wins over acceptingCalls." }
 *               acceptingCalls: { type: boolean, description: "Legacy: sets both call types when sent without a per-type flag." }
 *               acceptingChats: { type: boolean }
 *     responses:
 *       200:
 *         description: The updated profile.
 *       400:
 *         description: A flag was not a boolean, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/me/availability", patchAvailability);

/**
 * @swagger
 * /api/provider/me/complete-onboarding:
 *   post:
 *     summary: Mark the signup wizard's pricing + availability steps done
 *     description: >
 *       One-way and idempotent. This is the only thing `authService`'s `profileComplete`
 *       check reads for a service_provider — pricing defaults to all-zero and availability
 *       defaults to accepting everything, so neither value alone distinguishes "deliberately
 *       configured" from "never touched". Call once, at the end of the wizard.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: The updated profile, with `onboarded` now true.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.post("/me/complete-onboarding", postCompleteOnboarding);

/**
 * @swagger
 * /api/provider/me/verification:
 *   post:
 *     summary: Attach or replace the creator's voice sample
 *     description: >
 *       Records the sample and nothing else — it deliberately does NOT change
 *       `verification.state`. Creators are live from signup, so a live creator who updates
 *       their sample stays live, and a suspended creator cannot un-suspend themselves by
 *       re-uploading. Only an admin moves that state, in either direction.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [voiceSampleId]
 *             properties:
 *               voiceSampleId: { type: string, description: "A confirmed voice_sample media id owned by this creator." }
 *     responses:
 *       200:
 *         description: The updated profile, with the new voice sample attached.
 *       400:
 *         description: Missing voiceSampleId, wrong media kind, or unconfirmed upload.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider, or does not own the media.
 */
router.post("/me/verification", postVerification);

/**
 * @swagger
 * /api/provider/me/earnings:
 *   get:
 *     summary: The creator's earnings summary and ledger
 *     description: >
 *       Totals are gross credits earned per stream (calls, chat, content, subscriptions).
 *       The ledger is cursor-paginated newest-first and includes every wallet movement,
 *       debits included — the totals count only the credit side.
 *     tags: [Creator profile]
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
 *         description: Balance, per-stream totals, one page of ledger rows, and nextCursor (null on the last page).
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/earnings", getMyEarnings);

/**
 * @swagger
 * /api/provider/me/subscribers:
 *   get:
 *     summary: The creator's current subscribers
 *     description: >
 *       Everyone whose subscription still grants access — including subscribers who have
 *       cancelled but whose paid period has not run out yet. Each row also carries
 *       lifetime spend across every stream (calls, chat, content, subscriptions) and
 *       timesSubscribed, the exact count of every subscribe-or-renew payment ever made on
 *       this relationship — both computed fresh from the wallet ledger, not a cached
 *       counter. `topSpenders` (top 3, over every subscriber regardless of page or sort)
 *       rides along on every response.
 *
 *
 *       `sort=spend` returns a bounded top-`limit` ranking (max 100) instead of the usual
 *       cursor page — a ranking, not a feed, same reasoning as the admin creator
 *       leaderboard's `sort=earnings`.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [recent, spend], default: recent }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: Ignored when sort is spend.
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of subscribers, nextCursor, and topSpenders.
 *       400:
 *         description: Malformed cursor or limit.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/subscribers", getMySubscribers);

/**
 * @swagger
 * /api/provider/rate:
 *   patch:
 *     summary: "Legacy: set the per-minute audio and/or video rate"
 *     deprecated: true
 *     description: >
 *       Superseded by `PATCH /api/provider/me/pricing`, which also carries the chat and
 *       subscription prices. Kept as a thin alias that writes through to `pricing.*` so
 *       existing clients keep working. Prices must be whole credits.
 *     tags: [Creator profile]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Provide at least one of the two rates; omitted fields are left unchanged.
 *             properties:
 *               ratePerMinuteAudio: { type: integer, minimum: 0 }
 *               ratePerMinuteVideo: { type: integer, minimum: 0 }
 *     responses:
 *       200:
 *         description: Updated rates (both audio and video).
 *       400:
 *         description: Validation error.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.patch("/rate", setRate);

/**
 * @swagger
 * /api/provider/me/withdrawals/policy:
 *   get:
 *     summary: The current payout policy (minimum, conversion rate, fee)
 *     description: >
 *       Read fresh on every call — an admin-editable DB setting, not a client constant.
 *       `available` is false when no payout provider is configured (e.g. right after first
 *       deploy, before an admin enables one).
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ minimumCredits, creditToMinor, currency, feeMinor, available }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/withdrawals/policy", getWithdrawalPolicy);

/**
 * @swagger
 * /api/provider/me/payout-methods:
 *   get:
 *     summary: The creator's payout methods
 *     description: Raw bank/UPI details are never returned — only the masked label.
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ methods: [{ id, type, label, verified, isDefault }] }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *   post:
 *     summary: Add a payout method
 *     description: >
 *       Validated via RazorpayX Fund Account Validation when that provider is active, or
 *       verified immediately when the active provider is manual. Raw account details are
 *       sealed at rest and never returned by any API response.
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [type]
 *             description: >
 *               Details are flattened alongside type, not nested — for bank_account:
 *               accountHolderName, ifsc, accountNumber. For upi: vpa.
 *             properties:
 *               type: { type: string, enum: [bank_account, upi] }
 *               accountHolderName: { type: string }
 *               ifsc: { type: string }
 *               accountNumber: { type: string }
 *               vpa: { type: string }
 *     responses:
 *       200:
 *         description: The created method.
 *       400:
 *         description: Invalid type or malformed details.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.get("/me/payout-methods", getPayoutMethods);
router.post("/me/payout-methods", postPayoutMethod);

/**
 * @swagger
 * /api/provider/me/withdrawals:
 *   post:
 *     summary: Request a payout
 *     description: >
 *       Debits and holds the credits immediately — a rejection or provider failure returns
 *       them. 402 if the wallet balance can't cover it, 409 if the payout method isn't
 *       verified.
 *     tags: [Creator payouts]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [credits, payoutMethodId]
 *             properties:
 *               credits: { type: integer, minimum: 1 }
 *               payoutMethodId: { type: string }
 *     responses:
 *       201:
 *         description: The created withdrawal request, status "pending".
 *       400:
 *         description: Non-integer credits, or below the minimum.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 *       404:
 *         description: Payout method not found.
 *       409:
 *         description: Payout method is not verified.
 *       422:
 *         description: Insufficient wallet balance.
 *   get:
 *     summary: The creator's withdrawal history
 *     tags: [Creator payouts]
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
 *         description: One page of withdrawal requests and nextCursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not a service provider.
 */
router.post("/me/withdrawals", postWithdrawal);
router.get("/me/withdrawals", getWithdrawals);

export default router;
