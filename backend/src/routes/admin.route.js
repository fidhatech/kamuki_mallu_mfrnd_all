import express from "express";
import {
  listBypassNumbers,
  createBypassNumber,
  updateBypassNumber,
  deleteBypassNumber,
  listAuditLogs,
  getUsers,
  getCreators,
  getCreatorDetailHandler,
  getCreatorLiveStatus,
  getCreatorSubscribersHandler,
  postSuspendCreator,
  postRestoreCreator,
  postBulkSuspendCreators,
  postBulkRestoreCreators,
  getContent,
  postTakedownContent,
  postRestoreContent,
  postBulkTakedownContent,
  postBulkRestoreContent,
  postAdminCreatorMediaUploadUrl,
  postAdminCreatorMediaConfirm,
  postAdminCreateContent,
  getStats,
  getAnalyticsHandler,
  getInsightsHandler,
  patchCreatorPricing,
  getPlatformPricingHandler,
  patchPlatformPricing,
  patchCreatorAccess,
  patchCreatorAvailability,
  patchCreatorProfile,
  getTopupOrdersAdmin,
  getPaymentSettings,
  patchPaymentSettings,
  postRefundTopupOrder,
  getCoinSettingsAdmin,
  patchCoinSettingsAdmin,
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
 *     description: >
 *       Every bypass login and every admin mutation of the bypass registry. Each row's
 *       `actorName` is resolved from `actorId` in one batched lookup (the acting user's name,
 *       falling back to their email for an admin) — `null` for rows with no actor (a
 *       `bypass_login`, where the `phone` column already identifies who signed in).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: action
 *         schema:
 *           type: string
 *           enum: [bypass_login, bypass_created, bypass_updated, bypass_deleted, admin_login, admin_bootstrapped, admin_override_creator, admin_update_platform_pricing]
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
 * /api/admin/users:
 *   get:
 *     summary: Every plain `user` account
 *     description: >
 *       There was previously no admin view of individual users at all, only a bare count on
 *       the platform stats dashboard. `walletBalance` is the current balance; `totalSpentCredits`
 *       sums every debit this account has ever made (calls, chat, content, subscriptions) — an
 *       exact figure, since each of those is a fully-recorded, non-overwritten ledger row.
 *
 *
 *       `sort=spend` switches to a **leaderboard**: the top `limit` users platform-wide by
 *       lifetime spend (max 50), in one response with no `nextCursor` — a ranking is a bounded
 *       top-N, not a feed to page through. `sort=recent` (default) stays on the normal
 *       cursor-paginated list.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Case-insensitive match against name or phone.
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [recent, spend], default: recent }
 *         description: >
 *           `spend` returns a bounded, un-paginated top-`limit` leaderboard (max 50) instead of
 *           the usual cursor page.
 *       - in: query
 *         name: minSpend
 *         schema: { type: integer, minimum: 0 }
 *         description: >
 *           Only meaningful with `sort=spend` — spend is computed from the wallet ledger, not
 *           a field on the plain cursor-paginated list, so this 400s without it.
 *       - in: query
 *         name: maxSpend
 *         schema: { type: integer, minimum: 0 }
 *         description: Same requirement as `minSpend`.
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: Ignored when sort is spend.
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *         description: Capped at 50 when sort is spend.
 *     responses:
 *       200:
 *         description: One page of users and nextCursor.
 *       400:
 *         description: >
 *           Unknown sort value, or minSpend/maxSpend given without sort=spend (or minSpend
 *           greater than maxSpend).
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/users", getUsers);

/**
 * @swagger
 * /api/admin/creators:
 *   get:
 *     summary: Every creator, for takedown review
 *     description: >
 *       Moderation here is **reactive**, not a gate — every creator is live from signup and
 *       every post is published on creation. This lists them so an admin can find something
 *       to act on. `state=rejected` shows who is currently suspended.
 *
 *
 *       Each row carries `live`, which is the same condition accessService applies, so it
 *       answers "can anyone actually reach this creator right now".
 *
 *
 *       Each row also carries `online` (socket connected), `inCall` (active call),
 *       `inChat` (active chat session), `walletBalance` (current balance), and
 *       `earningsTotal` (cumulative earnings from calls, chat, content, and subscriptions).
 *
 *
 *       `sort=earnings` or `sort=wallet` switches to a **leaderboard**: the top creators by
 *       that number, up to `limit` (max 50), in one response with no `nextCursor` — a ranking
 *       is a bounded top-N, not a feed to page through. `sort=subscribers` (or the default
 *       `recent`) stays on the normal cursor-paginated list, just reordered.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: state
 *         schema: { type: string, enum: [approved, rejected, pending, unverified] }
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Case-insensitive match against the creator's display name.
 *       - in: query
 *         name: category
 *         schema: { type: string }
 *       - in: query
 *         name: language
 *         schema: { type: string }
 *       - in: query
 *         name: priceField
 *         schema: { type: string, enum: [audioPerMinute, videoPerMinute, chatPerMinute, subscriptionWeekly] }
 *         description: >
 *           Required alongside `minPrice`/`maxPrice` — which of a creator's four independent
 *           rates the range applies to.
 *       - in: query
 *         name: minPrice
 *         schema: { type: integer, minimum: 0 }
 *         description: Requires `priceField`.
 *       - in: query
 *         name: maxPrice
 *         schema: { type: integer, minimum: 0 }
 *         description: Requires `priceField`.
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [recent, subscribers, earnings, wallet], default: recent }
 *         description: >
 *           `earnings`/`wallet` return a bounded, un-paginated top-`limit` leaderboard (max
 *           50) instead of the usual cursor page.
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *         description: Ignored when `sort` is `earnings` or `wallet`.
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *         description: Capped at 50 when `sort` is `earnings` or `wallet`.
 *     responses:
 *       200:
 *         description: One page of creators and nextCursor.
 *       400:
 *         description: >
 *           Unknown state, a malformed cursor, or `minPrice`/`maxPrice` given without
 *           `priceField` (or `minPrice` greater than `maxPrice`).
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/creators", getCreators);

/**
 * @swagger
 * /api/admin/creators/{id}:
 *   get:
 *     summary: One creator's full admin detail
 *     description: >
 *       Everything the admin panel needs on a creator's page in one call: profile, pricing,
 *       access rules, availability, verification, phone, earnings-to-date and wallet
 *       balance, and a snapshot of live status (see `/live-status` for a cheaper endpoint
 *       to poll that alone).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The creator's full admin detail.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator (or the id belongs to a non-creator account).
 */
router.get("/creators/:id", getCreatorDetailHandler);

/**
 * @swagger
 * /api/admin/creators/{id}/live-status:
 *   get:
 *     summary: Just a creator's current call/chat status
 *     description: >
 *       Cheap on its own — meant to be polled every few seconds by a creator detail screen
 *       without refetching the whole profile.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Online flag, plus the active call and/or chat session if any.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.get("/creators/:id/live-status", getCreatorLiveStatus);

/**
 * @swagger
 * /api/admin/creators/{id}/subscribers:
 *   get:
 *     summary: This creator's subscribers, with lifetime spend and top spenders
 *     description: >
 *       The exact same response `GET /api/provider/me/subscribers` gives the creator about
 *       themselves — see that endpoint's own doc for the full field-by-field explanation of
 *       `timesSubscribed`, `totalSpentCredits`, `spendBreakdown` and `topSpenders`. An admin
 *       just supplies the creator id instead of it coming from their own token.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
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
 *         description: Malformed id, cursor, or sort value.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.get("/creators/:id/subscribers", getCreatorSubscribersHandler);

/**
 * @swagger
 * /api/admin/pricing:
 *   get:
 *     summary: Platform-wide prices and commission
 *     description: >
 *       What every creator follows unless their profile overrides that field. A null price
 *       means the feature is not available anywhere it isn't overridden — never free.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ pricing: { audioPerMinute, videoPerMinute, chatPerMinute, subscriptionWeekly }, commission: { audio, video, chat, subscription, content }, updatedAt }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *   patch:
 *     summary: Set platform-wide prices and/or commission
 *     description: >
 *       Applies at once to every creator who doesn't override the field. Prices are whole
 *       credits (null clears the platform price, making the feature unavailable); commission
 *       is a whole percent 0-100 of each charge, the platform's share rounded up. Calls and
 *       chats already running keep the rate and commission they started with. Written to
 *       AuthAuditLog as `admin_update_platform_pricing`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               pricing:
 *                 type: object
 *                 properties:
 *                   audioPerMinute: { type: integer, minimum: 0, nullable: true }
 *                   videoPerMinute: { type: integer, minimum: 0, nullable: true }
 *                   chatPerMinute: { type: integer, minimum: 0, nullable: true }
 *                   subscriptionWeekly: { type: integer, minimum: 0, nullable: true }
 *               subscriptionPeriodDays: { type: integer, minimum: 1, maximum: 365, description: "Days one subscription payment buys" }
 *               commission:
 *                 type: object
 *                 properties:
 *                   audio: { type: integer, minimum: 0, maximum: 100 }
 *                   video: { type: integer, minimum: 0, maximum: 100 }
 *                   chat: { type: integer, minimum: 0, maximum: 100 }
 *                   subscription: { type: integer, minimum: 0, maximum: 100 }
 *                   content: { type: integer, minimum: 0, maximum: 100 }
 *     responses:
 *       200:
 *         description: The updated platform pricing.
 *       400:
 *         description: A price or percent was out of range or fractional, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/pricing", getPlatformPricingHandler);
router.patch("/pricing", patchPlatformPricing);

/**
 * @swagger
 * /api/admin/creators/{id}/pricing:
 *   patch:
 *     summary: Override one creator's prices and/or commission
 *     description: >
 *       Only admins set prices. Each field is a whole number (an override for this creator)
 *       or null (drop the override and follow the platform again). Commission is a whole
 *       percent under `commission`. Written to AuthAuditLog as `admin_override_creator`.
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
 *               audioPerMinute: { type: integer, minimum: 0, nullable: true }
 *               videoPerMinute: { type: integer, minimum: 0, nullable: true }
 *               chatPerMinute: { type: integer, minimum: 0, nullable: true }
 *               subscriptionWeekly: { type: integer, minimum: 0, nullable: true }
 *               subscriptionPeriodDays: { type: integer, minimum: 1, maximum: 365, nullable: true }
 *               commission:
 *                 type: object
 *                 properties:
 *                   audio: { type: integer, minimum: 0, maximum: 100, nullable: true }
 *                   video: { type: integer, minimum: 0, maximum: 100, nullable: true }
 *                   chat: { type: integer, minimum: 0, maximum: 100, nullable: true }
 *                   subscription: { type: integer, minimum: 0, maximum: 100, nullable: true }
 *                   content: { type: integer, minimum: 0, maximum: 100, nullable: true }
 *     responses:
 *       200:
 *         description: The creator's profile with effective pricing, pricingOverride, commission and commissionOverride.
 *       400:
 *         description: A value was out of range or fractional, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.patch("/creators/:id/pricing", patchCreatorPricing);

/**
 * @swagger
 * /api/admin/creators/{id}/access:
 *   patch:
 *     summary: Admin override of a creator's access modes
 *     description: Same validation as `PATCH /api/provider/me/access`.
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
 *               audio: { type: string, enum: [open, subscribers_only] }
 *               video: { type: string, enum: [open, subscribers_only] }
 *               chat: { type: string, enum: [open, subscribers_only] }
 *     responses:
 *       200:
 *         description: The creator's updated profile.
 *       400:
 *         description: An unknown access mode, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.patch("/creators/:id/access", patchCreatorAccess);

/**
 * @swagger
 * /api/admin/creators/{id}/availability:
 *   patch:
 *     summary: Admin override of a creator's availability toggles
 *     description: Same validation as `PATCH /api/provider/me/availability`.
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
 *               acceptingAudioCalls: { type: boolean, description: "Voice calls. Precise; wins over acceptingCalls." }
 *               acceptingVideoCalls: { type: boolean, description: "Video calls. Precise; wins over acceptingCalls." }
 *               acceptingCalls: { type: boolean, description: "Legacy: sets both call types when sent without a per-type flag." }
 *               acceptingChats: { type: boolean }
 *     responses:
 *       200:
 *         description: The creator's updated profile.
 *       400:
 *         description: A non-boolean value, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.patch("/creators/:id/availability", patchCreatorAvailability);

/**
 * @swagger
 * /api/admin/creators/{id}/profile:
 *   patch:
 *     summary: Admin override of a creator's identity fields
 *     description: Same validation as `PATCH /api/provider/me`.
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
 *               displayName: { type: string, maxLength: 80 }
 *               bio: { type: string, maxLength: 500 }
 *               gender: { type: string, enum: [female, male, other] }
 *               dateOfBirth: { type: string, format: date }
 *               languages: { type: array, items: { type: string } }
 *               categories: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: The creator's updated profile.
 *       400:
 *         description: A validation error, or the body was empty.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.patch("/creators/:id/profile", patchCreatorProfile);

/**
 * @swagger
 * /api/admin/creators/{id}/suspend:
 *   post:
 *     summary: Suspend a creator
 *     description: >
 *       Takes them out of discovery and off every call and chat path immediately, because
 *       accessService reads the same state. Also hides their profile photo, cover photo and
 *       voice sample. Subscriptions and wallets are untouched — this is a visibility
 *       action, not a refund.
 *
 *
 *       The reason is required and is shown to the creator; a suspension with no reason
 *       gives them nothing to fix.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string, description: The creator's user id. }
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
 *         description: The suspended creator.
 *       400:
 *         description: Malformed id, or a missing reason.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.post("/creators/:id/suspend", postSuspendCreator);

/**
 * @swagger
 * /api/admin/creators/{id}/restore:
 *   post:
 *     summary: Restore a suspended creator
 *     description: Puts them back in discovery and un-hides the media the suspension hid.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The restored creator.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such creator.
 */
router.post("/creators/:id/restore", postRestoreCreator);

/**
 * @swagger
 * /api/admin/creators/bulk-suspend:
 *   post:
 *     summary: Suspend many creators in one call
 *     description: >
 *       Runs the same suspend path as `/creators/{id}/suspend` once per id. A bad id in the
 *       batch does not fail the others — check `failed` in the response.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids, reason]
 *             properties:
 *               ids: { type: array, items: { type: string } }
 *               reason: { type: string }
 *     responses:
 *       200:
 *         description: "{ succeeded: string[], failed: { id, error }[] }"
 *       400:
 *         description: Missing/empty ids, or missing reason.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/creators/bulk-suspend", postBulkSuspendCreators);

/**
 * @swagger
 * /api/admin/creators/bulk-restore:
 *   post:
 *     summary: Restore many creators in one call
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               ids: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: "{ succeeded: string[], failed: { id, error }[] }"
 *       400:
 *         description: Missing/empty ids.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/creators/bulk-restore", postBulkRestoreCreators);

/**
 * @swagger
 * /api/admin/content:
 *   get:
 *     summary: Every post, for takedown review
 *     description: >
 *       Posts are published on creation. `state=rejected` lists what has been taken down.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: state
 *         schema: { type: string, enum: [approved, rejected, pending] }
 *       - in: query
 *         name: q
 *         schema: { type: string }
 *         description: Case-insensitive match against the post's caption.
 *       - in: query
 *         name: visibility
 *         schema: { type: string, enum: [public, subscribers, paid] }
 *       - in: query
 *         name: creatorId
 *         schema: { type: string }
 *         description: Restrict to one creator's posts — what the creator detail page's Profile tab shows.
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of posts and nextCursor.
 *       400:
 *         description: Unknown state, or a malformed cursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/content", getContent);

/**
 * @swagger
 * /api/admin/creators/{id}/media/upload-url:
 *   post:
 *     summary: Presign a content upload attributed to this creator
 *     description: >
 *       Same presign a creator's own console gets, but the resulting Media row is owned by
 *       `{id}`, not the admin — required because `POST /api/admin/creators/{id}/content`
 *       only accepts media the creator owns. Part of "post on this creator's behalf".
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
 *             required: [kind, mimeType, sizeBytes]
 *             properties:
 *               kind: { type: string, enum: [content] }
 *               mimeType: { type: string }
 *               sizeBytes: { type: integer }
 *               width: { type: integer }
 *               height: { type: integer }
 *               durationSec: { type: integer }
 *     responses:
 *       201:
 *         description: mediaId, uploadUrl, s3Key, headers, expiresIn — PUT the bytes, then confirm.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/creators/:id/media/upload-url", postAdminCreatorMediaUploadUrl);

/**
 * @swagger
 * /api/admin/creators/{id}/media/{mediaId}/confirm:
 *   post:
 *     summary: Confirm a content upload made on this creator's behalf
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: mediaId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The confirmed media row.
 *       400:
 *         description: Not pending, or the object never landed in S3.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin, or the media does not belong to this creator.
 */
router.post("/creators/:id/media/:mediaId/confirm", postAdminCreatorMediaConfirm);

/**
 * @swagger
 * /api/admin/creators/{id}/content:
 *   post:
 *     summary: Publish a post on this creator's behalf
 *     description: >
 *       Same rules as the creator's own `POST /api/content` — media must already be
 *       confirmed and owned by this creator (see the two endpoints above). Live immediately,
 *       same as any other post; audit-logged since an admin is posting as someone else.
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
 *             required: [mediaIds]
 *             properties:
 *               caption: { type: string }
 *               mediaIds: { type: array, items: { type: string } }
 *               previewMediaId: { type: string }
 *               visibility: { type: string, enum: [public, subscribers, paid] }
 *               priceCredits: { type: integer }
 *     responses:
 *       201:
 *         description: The published post.
 *       400:
 *         description: Invalid body, or a media id not owned by this creator.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/creators/:id/content", postAdminCreateContent);

/**
 * @swagger
 * /api/admin/content/{id}/takedown:
 *   post:
 *     summary: Take a post down
 *     description: >
 *       It disappears from every feed, 404s for users, and its media stops resolving.
 *       A reason is required.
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
 *         description: The post, now unpublished.
 *       400:
 *         description: Malformed id, or a missing reason.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such post.
 */
router.post("/content/:id/takedown", postTakedownContent);

/**
 * @swagger
 * /api/admin/content/{id}/restore:
 *   post:
 *     summary: Restore a post that was taken down
 *     description: >
 *       Issues a NEW publishedAt, so the post returns to the top of the feed rather than
 *       back into history where nobody would see it again.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The restored post.
 *       400:
 *         description: Malformed id.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such post.
 */
router.post("/content/:id/restore", postRestoreContent);

/**
 * @swagger
 * /api/admin/content/bulk-takedown:
 *   post:
 *     summary: Take down many posts in one call
 *     description: >
 *       Runs the same takedown path as `/content/{id}/takedown` once per id. A bad id in the
 *       batch does not fail the others — check `failed` in the response.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids, reason]
 *             properties:
 *               ids: { type: array, items: { type: string } }
 *               reason: { type: string }
 *     responses:
 *       200:
 *         description: "{ succeeded: string[], failed: { id, error }[] }"
 *       400:
 *         description: Missing/empty ids, or missing reason.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/content/bulk-takedown", postBulkTakedownContent);

/**
 * @swagger
 * /api/admin/content/bulk-restore:
 *   post:
 *     summary: Restore many posts in one call
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               ids: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: "{ succeeded: string[], failed: { id, error }[] }"
 *       400:
 *         description: Missing/empty ids.
 *       403:
 *         description: Caller is not an admin.
 */
router.post("/content/bulk-restore", postBulkRestoreContent);

/**
 * @swagger
 * /api/admin/stats:
 *   get:
 *     summary: Platform totals
 *     description: >
 *       Counts plus credits in circulation and gross credits paid to creators by stream.
 *       That is spend, not revenue — there is no real money in the system yet.
 *       `suspendedCreators` and `content.takenDown` are the moderation counters.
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

/**
 * @swagger
 * /api/admin/analytics:
 *   get:
 *     summary: Earnings and activity time-series for the dashboard's Trends section
 *     description: >
 *       One row per day over the requested range, zero-filled for days with no activity.
 *       `earnings` sums the same four `*_credit` wallet-transaction types `GET /stats` already
 *       totals platform-wide, bucketed by day. `activity` buckets call count, chat-session
 *       count, and non-admin signups by day.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: range
 *         schema: { type: string, enum: [7d, 30d, 90d], default: 30d }
 *     responses:
 *       200:
 *         description: "{ range, earnings: [...], activity: [...] }"
 *       400:
 *         description: Unknown range.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/analytics", getAnalyticsHandler);

/**
 * @swagger
 * /api/admin/insights:
 *   get:
 *     summary: Derived dashboard insights — beyond the raw counts in /stats
 *     description: >
 *       Three things none of `/stats` or `/analytics` answer on their own:
 *       `kpis` — per-creator and per-spender averages, content takedown rate, and average
 *       billed call/chat length (`avgCallMinutes`/`avgChatMinutes` only average sessions that
 *       actually billed at least a minute, so a missed call never drags the figure toward
 *       zero); `topEarnersToday` — up to 5 creators ranked by earnings in the last 24h, the
 *       "who's hot right now" complement to the all-time Creators leaderboard;
 *       `hourlyActivity` — combined call+chat volume bucketed by UTC hour of day over the
 *       last 7 days, 24 entries always present (zero-filled), for spotting when the platform
 *       is actually busy.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ kpis, topEarnersToday: [...], hourlyActivity: [...] }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/insights", getInsightsHandler);

/**
 * @swagger
 * /api/admin/payment-settings:
 *   get:
 *     summary: Which payment provider mode is active
 *     description: >
 *       `mode` (test/live) is a runtime toggle stored in the database, not an env var — the
 *       whole point being that switching it takes effect immediately, with no backend
 *       restart and no app rebuild. `availableModes` reflects which key pairs actually have
 *       both an id and a secret set in the environment, so the console can disable switching
 *       to a mode that isn't configured yet.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ provider, mode, availableModes: [\"test\", \"live\"] }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/payment-settings", getPaymentSettings);

/**
 * @swagger
 * /api/admin/payment-settings:
 *   patch:
 *     summary: Switch the active payment provider mode
 *     description: >
 *       Refuses (422) to switch into a mode whose key pair isn't configured in the
 *       environment — an admin cannot accidentally point live traffic at nothing. Audit
 *       logged as `admin_razorpay_mode_change`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [mode]
 *             properties:
 *               mode: { type: string, enum: [test, live] }
 *     responses:
 *       200:
 *         description: "{ provider, mode, updatedAt }"
 *       400:
 *         description: Missing or invalid mode, or the provider has no switchable mode.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       422:
 *         description: That mode's key pair is not configured in the environment.
 */
router.patch("/payment-settings", patchPaymentSettings);

/**
 * @swagger
 * /api/admin/topup/orders:
 *   get:
 *     summary: Every wallet top-up order, across every user
 *     description: Visibility for support/finance — every order that was ever created, optionally filtered by status.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [created, paid, failed, refunded] }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: One page of orders and nextCursor.
 *       400:
 *         description: Unknown status, or a malformed cursor.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/topup/orders", getTopupOrdersAdmin);

/**
 * @swagger
 * /api/admin/topup/orders/{id}/refund:
 *   post:
 *     summary: Refund a paid top-up
 *     description: >
 *       Refunds the payment with the provider, then debits the credits back out of the
 *       user's wallet (`topup_reversal` ledger entry) and marks the order `refunded`. 409s if
 *       the order isn't currently `paid`; 422s if the user's wallet balance is now below the
 *       credited amount — those credits have already been spent and cannot be clawed back.
 *       Audit logged as `admin_topup_refund`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The refunded order.
 *       400:
 *         description: Malformed id, or the provider does not support refunds.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *       404:
 *         description: No such order.
 *       409:
 *         description: The order is not currently paid.
 *       422:
 *         description: The wallet balance is already below the credited amount.
 *       502:
 *         description: The refund request to the payment provider failed.
 */
router.post("/topup/orders/:id/refund", postRefundTopupOrder);

/**
 * @swagger
 * /api/admin/coins:
 *   get:
 *     summary: What users pay for coins, and the coin packs they can buy
 *     description: >
 *       `purchaseRate` is what users pay — `{ amountMinor, credits }`, "amountMinor paise buys
 *       credits coins" (₹100 buys 1200 → { 10000, 1200 }). A pack with its own price
 *       (`customPrice: true`, a deal like ₹199 for 3600) costs that; any other pack costs its
 *       coins at the ratio, rounded to the paisa. `withdrawalValueMinor` (read-only here, set with
 *       `PATCH /api/admin/payout-policy`) is what a creator is paid per coin, shown so the margin
 *       is visible. Until an admin sets a rate, 1 coin costs the withdrawal value.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: "{ purchaseRate: { amountMinor, credits }, withdrawalValueMinor, currency, packages: [{ id, credits, amountMinor, customPrice, regularAmountMinor, currency }], updatedAt }"
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 *   patch:
 *     summary: Set the purchase rate and/or replace the packs
 *     description: >
 *       Either field may be sent alone. `packages` replaces the whole list (1 to 12, display
 *       order); omit `id` for a new pack, keep it on an existing one. Give a pack
 *       `amountMinor` to fix its price (a deal); omit it to price the pack at the rate. Rejected if any pack
 *       would cost under ₹1. Orders already placed keep their amounts.
 *       Written to AuthAuditLog as `admin_coin_settings_change`.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               purchaseRate:
 *                 type: object
 *                 properties:
 *                   amountMinor: { type: integer, minimum: 1, example: 10000 }
 *                   credits: { type: integer, minimum: 1, example: 1200 }
 *               packages:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required: [credits]
 *                   properties:
 *                     id: { type: string, example: starter }
 *                     credits: { type: integer, minimum: 1 }
 *                     amountMinor: { type: integer, minimum: 100, example: 19900 }
 *     responses:
 *       200:
 *         description: The saved coin settings.
 *       400:
 *         description: A bad value, an empty or oversized list, a duplicate id, or a pack under ₹1.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not an admin.
 */
router.get("/coins", getCoinSettingsAdmin);
router.patch("/coins", patchCoinSettingsAdmin);

export default router;
