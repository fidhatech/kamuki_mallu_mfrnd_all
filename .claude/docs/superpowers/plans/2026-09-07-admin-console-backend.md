# Admin Console — Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a backend API surface so an admin can see a creator's live call/chat status,
earnings-to-date and wallet balance, and can override a creator's pricing, access rules,
availability, and profile fields — none of which exist on the admin API today.

**Architecture:** Two new service files reuse existing logic instead of duplicating it:
`adminInsightsService.js` (read-only: presence/registry lookups + wallet/earnings
aggregation) and `adminOverrideService.js` (write path: thin wrappers around the existing
creator-only `providerProfileService` functions, called with the target creator's id
instead of `req.user.id`). Both plug into the existing `admin.route.js` /
`admin.controller.js` / `AuthAuditLog` machinery — no new router, no schema migration.

**Tech Stack:** Node.js/Express (ES modules), Mongoose, Jest + Supertest, the existing
`mongodb-memory-server` test DB helper (no replica set needed — nothing here uses a
transaction).

**Spec:** `.claude/docs/superpowers/specs/2026-09-07-admin-console-design.md` — see its
"Backend" section for the full rationale (why each field is computed the way it is, why
`stats.totalEarnedCredits` is not trustworthy, why the audit call happens in the
controller). This plan implements that section exactly; read both.

## Global Constraints

- ES modules throughout — `import`/`export`, never `require`.
- Routes → controllers → services. Controllers stay thin and `throw new AppError(status,
  message)`; business logic lives in services.
- Every list endpoint is cursor-paginated, never offset (not new work here — reusing
  `moderationService.listCreators`, which already does this).
- Every new/changed route needs a `@swagger` JSDoc block directly above it, matching the
  style already in `admin.route.js`.
- Prices/credits are integers — already enforced by the `providerProfileService` functions
  this plan reuses; don't re-validate.
- Tests never touch the network — mock `providers/msg91.js` and `storage/providers/s3.js`
  at the module boundary exactly as `backend/tests/adminModerationApi.test.js` already does.
- No new environment variables.

---

### Task 1: Enrich `GET /api/admin/creators` with live status, wallet balance, and earnings

**Files:**
- Create: `backend/src/services/adminInsightsService.js`
- Modify: `backend/src/controllers/admin.controller.js` (the `getCreators` handler and its
  imports)
- Test: `backend/tests/adminInsightsApi.test.js`

**Interfaces:**
- Consumes: `moderationService.listCreators({cursor, limit, state})` → `{creators, nextCursor}`
  (existing, unchanged); `presence.isOnline(id)`, `callRegistry.findCallByUser(id)`,
  `chatRegistry.findSessionsForUser(id)` (existing, unchanged); `Wallet`, `WalletTransaction`
  models (existing).
- Produces: `adminInsightsService.getQuickStatus(creatorId)` →
  `{online: boolean, inCall: boolean, inChat: boolean}`. `adminInsightsService.listCreatorsEnriched({cursor, limit, state})`
  → same shape as `listCreators` but each row also carries `online`, `inCall`, `inChat`,
  `walletBalance` (number), `earningsTotal` (number). Later tasks (2 and 3) import
  `requireCreatorUser` from this same file, added in Task 2.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/adminInsightsApi.test.js`:

```js
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import mongoose from "mongoose";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms,
  sendWhatsApp,
}));

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");
const { applyTransaction } = await import("../src/services/walletService.js");
const { markOnline, clearAll: clearPresence } = await import("../src/realtime/presence.js");
const { registerCall, clearAll: clearCalls } = await import("../src/realtime/callRegistry.js");
const { registerSession, clearAll: clearChatSessions } = await import(
  "../src/realtime/chatRegistry.js"
);

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let userToken;

const makeCreator = () =>
  provisionUser({ phone: uniquePhone(), name: "Insights One", role: "service_provider" });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  clearPresence();
  clearCalls();
  clearChatSessions();
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("GET /api/admin/creators (enriched)", () => {
  it("flags online/in-call/in-chat and reports wallet balance and earnings", async () => {
    const creator = await makeCreator();
    await applyTransaction(creator._id, "seed", 200, "test-seed");
    await applyTransaction(creator._id, "call_credit", 40, "call-1");
    await applyTransaction(creator._id, "chat_credit", 10, "chat-1");
    markOnline(creator._id.toString(), "socket-1");
    registerCall("call-x", { callerId: new mongoose.Types.ObjectId(), providerId: creator._id });

    const res = await asAdmin(request(app).get(`${BASE}/creators`));

    expect(res.status).toBe(200);
    const row = res.body.creators.find((c) => c.userId === creator._id.toString());
    expect(row).toMatchObject({
      online: true,
      inCall: true,
      inChat: false,
      walletBalance: 250,
      earningsTotal: 50,
    });
  });

  it("reports zero balance and earnings for a creator with no wallet activity", async () => {
    const creator = await makeCreator();

    const res = await asAdmin(request(app).get(`${BASE}/creators`));

    const row = res.body.creators.find((c) => c.userId === creator._id.toString());
    expect(row).toMatchObject({
      online: false,
      inCall: false,
      inChat: false,
      walletBalance: 0,
      earningsTotal: 0,
    });
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).get(`${BASE}/creators`))).status).toBe(403);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && npm test -- adminInsightsApi`
Expected: FAIL — `adminInsightsService.js` doesn't exist yet, and the existing
`GET /api/admin/creators` response has no `online`/`inCall`/`inChat`/`walletBalance`/
`earningsTotal` fields.

- [ ] **Step 3: Create `adminInsightsService.js` and wire it in**

Create `backend/src/services/adminInsightsService.js`:

```js
import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { isOnline } from "../realtime/presence.js";
import { findCallByUser } from "../realtime/callRegistry.js";
import { findSessionsForUser } from "../realtime/chatRegistry.js";
import { listCreators as listCreatorsBase } from "./moderationService.js";

// Same four stream types moderationService.getPlatformStats already sums platform-wide.
const EARNING_TYPES = ["call_credit", "chat_credit", "content_credit", "subscription_credit"];

/** Registry-only, no DB access — cheap enough to call once per row of a paginated list. */
export const getQuickStatus = (creatorId) => {
  const id = creatorId.toString();
  return {
    online: isOnline(id),
    inCall: Boolean(findCallByUser(id)),
    inChat: findSessionsForUser(id).length > 0,
  };
};

/**
 * Every creator, admin view: live status, wallet balance and earnings-to-date layered onto
 * the existing moderation list. Batched, not per-row — one Wallet query and one
 * WalletTransaction aggregate for the whole page, matching how listCreators itself batches
 * the User lookup.
 */
export const listCreatorsEnriched = async ({ cursor, limit, state } = {}) => {
  const page = await listCreatorsBase({ cursor, limit, state });
  if (page.creators.length === 0) return page;

  const ids = page.creators.map((c) => c.userId);
  const objectIds = ids.map((id) => new mongoose.Types.ObjectId(id));

  const [wallets, earningsRows] = await Promise.all([
    Wallet.find({ userId: { $in: ids } }),
    WalletTransaction.aggregate([
      { $match: { userId: { $in: objectIds }, type: { $in: EARNING_TYPES } } },
      { $group: { _id: "$userId", total: { $sum: "$amount" } } },
    ]),
  ]);

  const balanceByUser = new Map(wallets.map((w) => [w.userId.toString(), w.balance]));
  const earningsByUser = new Map(earningsRows.map((r) => [r._id.toString(), r.total]));

  return {
    ...page,
    creators: page.creators.map((c) => ({
      ...c,
      ...getQuickStatus(c.userId),
      walletBalance: balanceByUser.get(c.userId) ?? 0,
      earningsTotal: earningsByUser.get(c.userId) ?? 0,
    })),
  };
};
```

In `backend/src/controllers/admin.controller.js`, change the import block that currently
reads:

```js
import {
  listCreators,
  suspendCreator,
  restoreCreator,
  listContent,
  takedownContent,
  restoreContent,
  getPlatformStats,
} from "../services/moderationService.js";
```

to:

```js
import {
  suspendCreator,
  restoreCreator,
  listContent,
  takedownContent,
  restoreContent,
  getPlatformStats,
} from "../services/moderationService.js";
import { listCreatorsEnriched } from "../services/adminInsightsService.js";
```

and change the `getCreators` handler from:

```js
export const getCreators = async (req, res) => {
  const { cursor, limit, state } = req.query;
  res.status(200).json(await listCreators({ cursor, limit, state }));
};
```

to:

```js
export const getCreators = async (req, res) => {
  const { cursor, limit, state } = req.query;
  res.status(200).json(await listCreatorsEnriched({ cursor, limit, state }));
};
```

Update the `@swagger` block for `GET /api/admin/creators` in `backend/src/routes/admin.route.js`
by adding the five new fields to its response schema description (find the existing
`router.get("/creators", getCreators);` block and extend the `description` text to mention
that each row also carries `online`, `inCall`, `inChat`, `walletBalance`, and
`earningsTotal`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd backend && npm test -- adminInsightsApi`
Expected: PASS (all three cases).

- [ ] **Step 5: Run the full backend suite to check nothing else broke**

Run: `cd backend && npm test`
Expected: PASS, same count as before plus the 3 new cases (the existing
`adminModerationApi.test.js` creator-list assertions use `toMatchObject`, which ignores
extra fields, so they stay green).

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/adminInsightsService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminInsightsApi.test.js
git commit -m "feat(admin): enrich the creator list with live status, wallet balance, and earnings"
```

---

### Task 2: `GET /api/admin/creators/:id` and `GET /api/admin/creators/:id/live-status`

**Files:**
- Modify: `backend/src/services/adminInsightsService.js` (add `requireCreatorUser`,
  `getLiveStatus`, `getCreatorEarnings`, `getCreatorDetail`)
- Modify: `backend/src/controllers/admin.controller.js` (two new handlers)
- Modify: `backend/src/routes/admin.route.js` (two new routes)
- Test: `backend/tests/adminInsightsApi.test.js` (append)

**Interfaces:**
- Consumes: `providerProfileService.getOwnProfile(userId)` (existing — returns the full
  profile/pricing/access/availability/verification/stats shape), `providerProfileService.getEarnings(userId, {limit})`
  (existing — returns `{balance, totals, transactions, nextCursor}`), `User` model,
  `Call`/`ChatSession` models (existing).
- Produces: `adminInsightsService.requireCreatorUser(creatorId)` → resolves to the `User`
  document or throws `AppError(404, "creator not found")`. **Task 3 imports this function
  directly from `adminInsightsService.js`.** `adminInsightsService.getLiveStatus(creatorId)`
  → `{online: boolean, call: CallDetail|null, chat: ChatDetail|null}` where `CallDetail =
  {callId, callType, status, startedAt, minutesBilled, ratePerMinuteSnapshot, otherPartyId}`
  and `ChatDetail = {sessionId, threadId, status, startedAt, minutesBilled,
  ratePerMinuteSnapshot, otherPartyId}`. `adminInsightsService.getCreatorDetail(creatorId)`
  → the full detail payload (profile fields + `phone` + `live` + `earnings: {balance,
  totals}` + `liveStatus`).

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/adminInsightsApi.test.js` (add these imports alongside the
existing ones near the top of the file):

```js
const { default: Call } = await import("../src/models/Call.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
```

Add these `describe` blocks at the end of the file:

```js
describe("GET /api/admin/creators/:id", () => {
  it("404s an id that isn't a service_provider", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (await asAdmin(request(app).get(`${BASE}/creators/${plainUser._id}`))).status
    ).toBe(404);
  });

  it("400s a malformed id", async () => {
    expect((await asAdmin(request(app).get(`${BASE}/creators/nope`))).status).toBe(400);
  });

  it("merges profile, phone, earnings and wallet balance", async () => {
    const creator = await makeCreator();
    await applyTransaction(creator._id, "seed", 300, "test-seed");
    await applyTransaction(creator._id, "call_credit", 25, "call-1");

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}`));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      userId: creator._id.toString(),
      phone: creator.phone,
      live: true,
      earnings: { balance: 325, totals: { calls: 25 } },
      liveStatus: { online: false, call: null, chat: null },
    });
    expect(res.body.pricing).toBeDefined();
    expect(res.body.access).toBeDefined();
    expect(res.body.availability).toBeDefined();
  });

  it("403s a non-admin", async () => {
    const creator = await makeCreator();
    expect(
      (await asUser(request(app).get(`${BASE}/creators/${creator._id}`))).status
    ).toBe(403);
  });
});

describe("GET /api/admin/creators/:id/live-status", () => {
  it("reports an ongoing call in progress", async () => {
    const creator = await makeCreator();
    const caller = await provisionUser({ phone: uniquePhone(), name: "Caller", role: "user" });
    const call = await Call.create({
      callerId: caller._id,
      providerId: creator._id,
      callType: "audio",
      status: "ongoing",
      ratePerMinuteSnapshot: 10,
      minutesBilled: 2,
      startedAt: new Date(),
    });
    registerCall(call._id.toString(), { callerId: caller._id, providerId: creator._id });

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}/live-status`));

    expect(res.status).toBe(200);
    expect(res.body.online).toBe(false);
    expect(res.body.call).toMatchObject({
      callId: call._id.toString(),
      callType: "audio",
      status: "ongoing",
      minutesBilled: 2,
      ratePerMinuteSnapshot: 10,
      otherPartyId: caller._id.toString(),
    });
    expect(res.body.chat).toBeNull();
  });

  it("reports an active chat session", async () => {
    const creator = await makeCreator();
    const chatUser = await provisionUser({ phone: uniquePhone(), name: "Chatter", role: "user" });
    const threadId = new mongoose.Types.ObjectId();
    const session = await ChatSession.create({
      threadId,
      userId: chatUser._id,
      creatorId: creator._id,
      status: "active",
      ratePerMinuteSnapshot: 5,
      minutesBilled: 1,
    });
    registerSession(session._id.toString(), {
      threadId,
      userId: chatUser._id,
      creatorId: creator._id,
      ratePerMinute: 5,
    });

    const res = await asAdmin(request(app).get(`${BASE}/creators/${creator._id}/live-status`));

    expect(res.status).toBe(200);
    expect(res.body.call).toBeNull();
    expect(res.body.chat).toMatchObject({
      sessionId: session._id.toString(),
      threadId: threadId.toString(),
      status: "active",
      minutesBilled: 1,
      ratePerMinuteSnapshot: 5,
      otherPartyId: chatUser._id.toString(),
    });
  });

  it("404s a non-creator id", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (await asAdmin(request(app).get(`${BASE}/creators/${plainUser._id}/live-status`))).status
    ).toBe(404);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && npm test -- adminInsightsApi`
Expected: FAIL — the two new routes don't exist yet (404 from Express's own catch-all, not
the intended `AppError` 404s; the merge/live-status assertions have nothing to hit).

- [ ] **Step 3: Implement**

Append to `backend/src/services/adminInsightsService.js` (add these imports to the top of
the file, alongside the existing ones):

```js
import User from "../models/User.js";
import Call from "../models/Call.js";
import ChatSession from "../models/ChatSession.js";
import { AppError } from "../utils/AppError.js";
import { requireObjectId } from "../utils/objectId.js";
import { getOwnProfile, getEarnings } from "./providerProfileService.js";
```

Append these exports:

```js
export const requireCreatorUser = async (creatorId) => {
  requireObjectId(creatorId, "creator id");
  const user = await User.findById(creatorId);
  if (!user || user.role !== "service_provider") {
    throw new AppError(404, "creator not found");
  }
  return user;
};

export const getLiveStatus = async (creatorId) => {
  await requireCreatorUser(creatorId);
  const id = creatorId.toString();

  let call = null;
  const callEntry = findCallByUser(id);
  if (callEntry) {
    const doc = await Call.findById(callEntry.callId);
    if (doc) {
      call = {
        callId: doc._id.toString(),
        callType: doc.callType,
        status: doc.status,
        startedAt: doc.startedAt,
        minutesBilled: doc.minutesBilled,
        ratePerMinuteSnapshot: doc.ratePerMinuteSnapshot,
        otherPartyId: (
          doc.providerId.toString() === id ? doc.callerId : doc.providerId
        ).toString(),
      };
    }
  }

  let chat = null;
  const [sessionEntry] = findSessionsForUser(id);
  if (sessionEntry) {
    const doc = await ChatSession.findById(sessionEntry.sessionId);
    if (doc) {
      chat = {
        sessionId: doc._id.toString(),
        threadId: doc.threadId.toString(),
        status: doc.status,
        startedAt: doc.startedAt,
        minutesBilled: doc.minutesBilled,
        ratePerMinuteSnapshot: doc.ratePerMinuteSnapshot,
        otherPartyId: (
          doc.creatorId.toString() === id ? doc.userId : doc.creatorId
        ).toString(),
      };
    }
  }

  return { online: isOnline(id), call, chat };
};

/** Totals only — the admin console shows sums, not a full ledger, on this screen. */
export const getCreatorEarnings = async (creatorId) => {
  const { balance, totals } = await getEarnings(creatorId, { limit: 1 });
  return { balance, totals };
};

export const getCreatorDetail = async (creatorId) => {
  const user = await requireCreatorUser(creatorId);
  const [profile, earnings, liveStatus] = await Promise.all([
    getOwnProfile(creatorId),
    getCreatorEarnings(creatorId),
    getLiveStatus(creatorId),
  ]);

  return {
    ...profile,
    phone: user.phone ?? null,
    live: profile.verification.state === "approved",
    earnings,
    liveStatus,
  };
};
```

In `backend/src/controllers/admin.controller.js`, extend the import from
`adminInsightsService.js` to:

```js
import { listCreatorsEnriched, getCreatorDetail, getLiveStatus } from "../services/adminInsightsService.js";
```

and add two handlers, placed after `getCreators`:

```js
export const getCreatorDetailHandler = async (req, res) => {
  res.status(200).json(await getCreatorDetail(req.params.id));
};

export const getCreatorLiveStatus = async (req, res) => {
  res.status(200).json(await getLiveStatus(req.params.id));
};
```

In `backend/src/routes/admin.route.js`, add the import names to the existing controller
import, and add two routes directly after `router.get("/creators", getCreators);`:

```js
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && npm test -- adminInsightsApi`
Expected: PASS.

- [ ] **Step 5: Run the full backend suite**

Run: `cd backend && npm test`
Expected: PASS, no regressions.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/adminInsightsService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminInsightsApi.test.js
git commit -m "feat(admin): add creator detail and live-status endpoints"
```

---

### Task 3: Admin override endpoints (pricing, access, availability, profile)

**Files:**
- Create: `backend/src/services/adminOverrideService.js`
- Modify: `backend/src/models/AuthAuditLog.js` (add `"admin_override_creator"` to the
  action enum)
- Modify: `backend/src/controllers/admin.controller.js` (four new handlers)
- Modify: `backend/src/routes/admin.route.js` (four new routes)
- Test: `backend/tests/adminOverrideApi.test.js`

**Interfaces:**
- Consumes: `adminInsightsService.requireCreatorUser` (from Task 2);
  `providerProfileService.updatePricing/updateAccess/updateAvailability/updateProfile(userId,
  body)` (existing, unchanged — same functions the creator's own `/api/provider/me/*`
  routes call); `auditService.audit({action, actorId, meta, ip})` and `auditService.clientIp(req)`
  (existing).
- Produces: `adminOverrideService.overrideCreatorPricing/Access/Availability/Profile(creatorId,
  body)`, each resolving to the same `serializeOwnProfile`-shaped object
  `providerProfileService` already returns, or rejecting with the same `AppError` the
  underlying function throws.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/adminOverrideApi.test.js`:

```js
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

const sendSms = jest.fn(async () => ({ providerRequestId: "sms-1" }));
const sendWhatsApp = jest.fn(async () => ({ providerRequestId: "wa-1" }));
jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms,
  sendWhatsApp,
}));

const getSignedUploadUrl = jest.fn(async ({ key }) => `https://s3.test/upload/${key}`);
const getSignedDownloadUrl = jest.fn(async ({ key }) => `https://s3.test/view/${key}`);
const objectExists = jest.fn(async () => true);
const deleteObject = jest.fn(async () => true);
const isConfigured = jest.fn(() => true);
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl,
  getSignedDownloadUrl,
  objectExists,
  deleteObject,
  isConfigured,
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: AuthAuditLog } = await import("../src/models/AuthAuditLog.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let adminId;
let userToken;

const makeCreator = () =>
  provisionUser({ phone: uniquePhone(), name: "Override One", role: "service_provider" });

beforeAll(async () => {
  await connectTestDb();
  await User.syncIndexes();
});

beforeEach(async () => {
  const admin = await User.create({
    email: `admin${(phoneSeq += 1)}@fidha.test`,
    passwordHash: await hashPassword("s3cret"),
    name: "Admin",
    role: "admin",
  });
  adminId = admin._id.toString();
  adminToken = signToken({ id: admin._id, role: "admin" });

  const user = await provisionUser({ phone: uniquePhone(), name: "U", role: "user" });
  userToken = signToken({ id: user._id, role: "user" });
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("PATCH /api/admin/creators/:id/pricing", () => {
  it("overrides a creator's prices and writes an audit row", async () => {
    const creator = await makeCreator();

    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/pricing`)
    ).send({ audioPerMinute: 15, chatPerMinute: 3 });

    expect(res.status).toBe(200);
    expect(res.body.pricing).toMatchObject({ audioPerMinute: 15, chatPerMinute: 3 });

    const rows = await AuthAuditLog.find({ action: "admin_override_creator" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: expect.anything(),
      meta: { creatorId: creator._id.toString(), section: "pricing" },
    });
    expect(rows[0].actorId.toString()).toBe(adminId);
    expect(rows[0].meta.fields.sort()).toEqual(["audioPerMinute", "chatPerMinute"]);
  });

  it("rejects a fractional price with the same validation providerProfileService uses", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/pricing`)
    ).send({ audioPerMinute: 2.5 });
    expect(res.status).toBe(400);
  });

  it("404s a non-creator id, 400s a malformed one, 403s a non-admin", async () => {
    const plainUser = await provisionUser({ phone: uniquePhone(), name: "P", role: "user" });
    expect(
      (
        await asAdmin(request(app).patch(`${BASE}/creators/${plainUser._id}/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(404);
    expect(
      (
        await asAdmin(request(app).patch(`${BASE}/creators/nope/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(400);

    const creator = await makeCreator();
    expect(
      (
        await asUser(request(app).patch(`${BASE}/creators/${creator._id}/pricing`)).send({
          audioPerMinute: 10,
        })
      ).status
    ).toBe(403);
  });
});

describe("PATCH /api/admin/creators/:id/access", () => {
  it("overrides access modes", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/access`)
    ).send({ audio: "subscribers_only" });
    expect(res.status).toBe(200);
    expect(res.body.access.audio).toBe("subscribers_only");
  });

  it("rejects an unknown access mode", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/access`)
    ).send({ audio: "sometimes" });
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/admin/creators/:id/availability", () => {
  it("overrides availability toggles", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/availability`)
    ).send({ acceptingCalls: false });
    expect(res.status).toBe(200);
    expect(res.body.availability.acceptingCalls).toBe(false);
  });
});

describe("PATCH /api/admin/creators/:id/profile", () => {
  it("overrides profile text fields", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/profile`)
    ).send({ displayName: "Renamed By Admin", bio: "edited" });
    expect(res.status).toBe(200);
    expect(res.body.displayName).toBe("Renamed By Admin");
    expect(res.body.bio).toBe("edited");
  });

  it("rejects an empty body the same way the creator's own route does", async () => {
    const creator = await makeCreator();
    const res = await asAdmin(
      request(app).patch(`${BASE}/creators/${creator._id}/profile`)
    ).send({});
    expect(res.status).toBe(400);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && npm test -- adminOverrideApi`
Expected: FAIL — none of the four routes exist yet.

- [ ] **Step 3: Implement**

In `backend/src/models/AuthAuditLog.js`, add `"admin_override_creator"` to the `action`
enum array (alongside `"bypass_login"`, `"admin_login"`, etc.).

Create `backend/src/services/adminOverrideService.js`:

```js
import { requireCreatorUser } from "./adminInsightsService.js";
import {
  updatePricing,
  updateAccess,
  updateAvailability,
  updateProfile,
} from "./providerProfileService.js";

export const overrideCreatorPricing = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updatePricing(creatorId, body);
};

export const overrideCreatorAccess = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateAccess(creatorId, body);
};

export const overrideCreatorAvailability = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateAvailability(creatorId, body);
};

export const overrideCreatorProfile = async (creatorId, body) => {
  await requireCreatorUser(creatorId);
  return updateProfile(creatorId, body);
};
```

In `backend/src/controllers/admin.controller.js`, add an import:

```js
import {
  overrideCreatorPricing,
  overrideCreatorAccess,
  overrideCreatorAvailability,
  overrideCreatorProfile,
} from "../services/adminOverrideService.js";
```

and add four handlers:

```js
const auditOverride = (req, section) =>
  audit({
    action: "admin_override_creator",
    actorId: req.user.id,
    meta: { creatorId: req.params.id, section, fields: Object.keys(req.body) },
    ip: clientIp(req),
  });

export const patchCreatorPricing = async (req, res) => {
  const profile = await overrideCreatorPricing(req.params.id, req.body);
  await auditOverride(req, "pricing");
  res.status(200).json(profile);
};

export const patchCreatorAccess = async (req, res) => {
  const profile = await overrideCreatorAccess(req.params.id, req.body);
  await auditOverride(req, "access");
  res.status(200).json(profile);
};

export const patchCreatorAvailability = async (req, res) => {
  const profile = await overrideCreatorAvailability(req.params.id, req.body);
  await auditOverride(req, "availability");
  res.status(200).json(profile);
};

export const patchCreatorProfile = async (req, res) => {
  const profile = await overrideCreatorProfile(req.params.id, req.body);
  await auditOverride(req, "profile");
  res.status(200).json(profile);
};
```

In `backend/src/routes/admin.route.js`, import the four new handler names and add four
routes after `router.get("/creators/:id/live-status", ...)`:

```js
/**
 * @swagger
 * /api/admin/creators/{id}/pricing:
 *   patch:
 *     summary: Admin override of a creator's prices
 *     description: >
 *       Same validation as the creator's own `PATCH /api/provider/me/pricing` — whole
 *       credits only. Written to AuthAuditLog as `admin_override_creator`.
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
 *               audioPerMinute: { type: integer, minimum: 0 }
 *               videoPerMinute: { type: integer, minimum: 0 }
 *               chatPerMinute: { type: integer, minimum: 0 }
 *               subscriptionWeekly: { type: integer, minimum: 0 }
 *     responses:
 *       200:
 *         description: The creator's updated profile.
 *       400:
 *         description: A price was negative or fractional, or the body was empty.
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
 *               acceptingCalls: { type: boolean }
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && npm test -- adminOverrideApi`
Expected: PASS.

- [ ] **Step 5: Run the full backend suite, lint, and the full test count**

Run: `cd backend && npm run lint && npm test`
Expected: lint clean; full suite passes (589 + new cases from all three tasks).

- [ ] **Step 6: Commit**

```bash
git add backend/src/models/AuthAuditLog.js backend/src/services/adminOverrideService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminOverrideApi.test.js
git commit -m "feat(admin): add pricing/access/availability/profile override endpoints"
```

---

## After this plan

The backend is done and independently verifiable (`npm test`, `npm run lint`, and
`/api-docs` shows the seven new/changed endpoints). The companion plan,
`.claude/docs/superpowers/plans/2026-09-07-admin-console-frontend.md`, builds
`admin-console/` against this API.
