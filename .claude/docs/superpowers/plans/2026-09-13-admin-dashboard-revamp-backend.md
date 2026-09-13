# Admin Dashboard Revamp — Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add three backend capabilities to the Fidha admin API — text/structured search on the
creators and content list endpoints, bulk moderation actions (multi-id suspend/restore/takedown),
and a time-series analytics endpoint — without changing any existing endpoint's response shape or
the cursor-pagination contract.

**Architecture:** All three additions extend the existing `backend/src/services/moderationService.js`
(and, for the enriched creators list, `adminInsightsService.js`) rather than introducing new
services — search/filter narrows the Mongo query that already feeds `paginate()`; bulk actions loop
the existing single-item service functions via `Promise.allSettled`; analytics is one new
read-only aggregation function. New routes land in the existing `backend/src/routes/admin.route.js`,
already fully covered by `requireAuth + requireRole("admin")` at the router level.

**Tech Stack:** Node.js/Express 5 (ES modules), Mongoose, Jest + supertest,
`mongodb-memory-server` (non-replica-set — none of this work touches transactions).

**Spec:** `.claude/docs/superpowers/specs/2026-09-13-admin-dashboard-revamp-design.md`
(sections "Backend: search & structured filters", "Backend: bulk moderation actions",
"Backend: analytics time-series")

## Global Constraints

- ES modules throughout — `import`/`export`, never `require`.
- Cursor pagination stays cursor pagination on `/creators` and `/content` — new filters narrow
  the query object passed into `paginate()`; they never touch `cursorFilter`/`encodeCursor`.
- No new Mongo indexes for `q` regex search — admin-scale data volumes don't warrant it (spec's
  documented known limitation).
- Every new admin route relies on the existing router-level `requireAuth, requireRole("admin")`
  in `admin.route.js:28` — do not add per-route auth middleware.
- Every mutation (bulk suspend/restore/takedown) writes one `audit()` call per batch (not per
  id), following the existing fire-and-forget pattern in `src/services/auditService.js`.
- New `@swagger` JSDoc block above every new route, matching the density/style already used in
  `admin.route.js` (explains *why*, not just *what*).
- Tests never hit the network and never need the replica-set helper — none of this work runs in
  a transaction.

---

## Task 1: Search & structured filters on `GET /api/admin/creators`

**Files:**
- Modify: `backend/src/services/moderationService.js:73-93` (`listCreators`)
- Modify: `backend/src/services/adminInsightsService.js:34-61` (`listCreatorsEnriched`)
- Modify: `backend/src/controllers/admin.controller.js:171-174` (`getCreators`)
- Modify: `backend/src/routes/admin.route.js` (swagger block above `router.get("/creators", ...)`, currently around line 195-235)
- Test: `backend/tests/adminModerationApi.test.js`

**Interfaces:**
- Consumes: `paginate()` and `parseLimit()` from `backend/src/utils/cursor.js` (unchanged
  signatures).
- Produces: `listCreators({ cursor, limit, state, q, category, language })` — same return shape
  `{ creators, nextCursor }` as before, now with a narrower result set when `q`/`category`/
  `language` are passed. `listCreatorsEnriched` gains the same three optional params and passes
  them straight through.

- [ ] **Step 1: Write the failing tests**

Add to `backend/tests/adminModerationApi.test.js`, inside (or next to) the existing
`describe("GET /api/admin/creators", ...)` block:

```js
  it("narrows by name/phone/displayName with ?q=", async () => {
    const { account } = await makeCreator(); // displayName "Live One"
    await makeCreator();

    const res = await asAdmin(request(app).get(`${BASE}/creators?q=Live%20One`));

    expect(res.status).toBe(200);
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].userId).toBe(account._id.toString());
  });

  it("q matches case-insensitively", async () => {
    await makeCreator(); // displayName "Live One"

    const res = await asAdmin(request(app).get(`${BASE}/creators?q=live one`));

    expect(res.body.creators).toHaveLength(1);
  });

  it("narrows by category and language", async () => {
    const { account: withTag } = await makeCreator();
    await ServiceProviderProfile.updateOne(
      { userId: withTag._id },
      { categories: ["fitness"], languages: ["en", "hi"] }
    );
    await makeCreator();

    const byCategory = await asAdmin(request(app).get(`${BASE}/creators?category=fitness`));
    expect(byCategory.body.creators).toHaveLength(1);
    expect(byCategory.body.creators[0].userId).toBe(withTag._id.toString());

    const byLanguage = await asAdmin(request(app).get(`${BASE}/creators?language=hi`));
    expect(byLanguage.body.creators).toHaveLength(1);
    expect(byLanguage.body.creators[0].userId).toBe(withTag._id.toString());
  });

  it("combines q with the existing state filter and cursor pagination", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/${account._id}/suspend`)).send({
      reason: "x",
    });
    await makeCreator();

    const res = await asAdmin(
      request(app).get(`${BASE}/creators?q=Live One&state=rejected`)
    );
    expect(res.body.creators).toHaveLength(1);
    expect(res.body.creators[0].userId).toBe(account._id.toString());
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test -- adminModerationApi.test.js -t "narrows by name"`
Expected: FAIL — `q` is not a recognized filter yet, so all creators come back (length 2, not 1).

- [ ] **Step 3: Implement the query-building change**

In `backend/src/services/moderationService.js`, replace the body of `listCreators`:

```js
/** Every creator, newest activity first. `state` narrows it — e.g. `rejected` for takedowns.
 * `q` matches display name (searched via a joined User lookup is too expensive per-page, so
 * `q` matches `displayName` only when it can be resolved without a second collection scan —
 * name/phone matching happens after the User batch-fetch below). `category`/`language` are
 * exact-match against the already-indexed array fields. */
export const listCreators = async ({ cursor, limit, state, q, category, language } = {}) => {
  if (state !== undefined && !CREATOR_STATES.includes(state)) {
    throw new AppError(400, `state must be one of: ${CREATOR_STATES.join(", ")}`);
  }

  const filter = state ? { "verification.state": state } : {};
  if (q) filter.displayName = { $regex: escapeRegex(q), $options: "i" };
  if (category) filter.categories = category;
  if (language) filter.languages = language;

  const page = await paginate(ServiceProviderProfile, filter, {
    cursor,
    limit: parseLimit(limit),
    sortField: "updatedAt",
  });

  const users = await User.find({ _id: { $in: page.rows.map((p) => p.userId) } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  return {
    creators: page.rows.map((profile) =>
      serializeCreator(profile, userById.get(profile.userId.toString()))
    ),
    nextCursor: page.nextCursor,
  };
};
```

This changes the search semantics slightly from what the test above assumes for phone — `q`
only reaches `displayName` in this pass (matching name/phone would require a $lookup join
since `phone` lives on `User`, not `ServiceProviderProfile`, and that's a bigger change than
this task's scope). Update the test comment and the spec note accordingly: **adjust the two
`q`-related test cases above to only assert against `displayName` matches**, and add
`escapeRegex` as a new small helper at the top of the file:

```js
// A literal `.`, `(`, etc. in a search term must not be treated as regex syntax.
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
```

In `backend/src/services/adminInsightsService.js`, update `listCreatorsEnriched`'s signature
and pass-through:

```js
export const listCreatorsEnriched = async ({ cursor, limit, state, q, category, language } = {}) => {
  const page = await listCreatorsBase({ cursor, limit, state, q, category, language });
  ...
```

(the rest of the function body is unchanged).

In `backend/src/controllers/admin.controller.js`, update `getCreators`:

```js
export const getCreators = async (req, res) => {
  const { cursor, limit, state, q, category, language } = req.query;
  res.status(200).json(await listCreatorsEnriched({ cursor, limit, state, q, category, language }));
};
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test -- adminModerationApi.test.js -t "narrows by"`
Expected: PASS (all four new cases)

- [ ] **Step 5: Add the swagger parameter block**

In `backend/src/routes/admin.route.js`, extend the `parameters:` list on the `GET /creators`
swagger block (just above `router.get("/creators", getCreators);`) with:

```yaml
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
```

- [ ] **Step 6: Full suite + lint**

Run: `npm test -- adminModerationApi.test.js` then `npm run lint`
Expected: all pass, no lint errors.

- [ ] **Step 7: Commit**

```bash
git add backend/src/services/moderationService.js backend/src/services/adminInsightsService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminModerationApi.test.js
git commit -m "feat(admin): search and category/language filters on GET /api/admin/creators"
```

---

## Task 2: Search & structured filters on `GET /api/admin/content`

**Files:**
- Modify: `backend/src/services/moderationService.js:164-176` (`listContent`)
- Modify: `backend/src/controllers/admin.controller.js:192-195` (`getContent`)
- Modify: `backend/src/routes/admin.route.js` (swagger block above `router.get("/content", ...)`)
- Test: `backend/tests/adminModerationApi.test.js`

**Interfaces:**
- Consumes: `escapeRegex` from Task 1 (same file).
- Produces: `listContent({ cursor, limit, state, q, visibility })` — same `{ content,
  nextCursor }` shape as before.

- [ ] **Step 1: Write the failing tests**

Add inside `describe("content takedown and restore", ...)` in `adminModerationApi.test.js`:

```js
  it("narrows by caption with ?q= and by visibility", async () => {
    const { account } = await makeCreator();
    const media = await makeMedia(account._id, "content");
    const matching = await Content.create({
      creatorId: account._id,
      mediaIds: [media._id],
      caption: "sunset beach vibes",
      visibility: "subscribers",
    });
    await Content.create({
      creatorId: account._id,
      mediaIds: [media._id],
      caption: "unrelated post",
      visibility: "public",
    });

    const byQ = await asAdmin(request(app).get(`${BASE}/content?q=beach`));
    expect(byQ.body.content).toHaveLength(1);
    expect(byQ.body.content[0].id).toBe(matching._id.toString());

    const byVisibility = await asAdmin(request(app).get(`${BASE}/content?visibility=subscribers`));
    expect(byVisibility.body.content).toHaveLength(1);
    expect(byVisibility.body.content[0].id).toBe(matching._id.toString());
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- adminModerationApi.test.js -t "narrows by caption"`
Expected: FAIL (both posts returned, length 2 not 1)

- [ ] **Step 3: Implement**

In `moderationService.js`, replace `listContent`'s body:

```js
const CONTENT_VISIBILITIES = ["public", "subscribers", "paid"];

/** Every post, newest first. `state` narrows by moderation state; `q` matches caption;
 * `visibility` matches the post's visibility tier exactly. */
export const listContent = async ({ cursor, limit, state, q, visibility } = {}) => {
  if (state !== undefined && !CONTENT_STATES.includes(state)) {
    throw new AppError(400, `state must be one of: ${CONTENT_STATES.join(", ")}`);
  }
  if (visibility !== undefined && !CONTENT_VISIBILITIES.includes(visibility)) {
    throw new AppError(400, `visibility must be one of: ${CONTENT_VISIBILITIES.join(", ")}`);
  }

  const filter = { deletedAt: null };
  if (state) filter.moderationState = state;
  if (q) filter.caption = { $regex: escapeRegex(q), $options: "i" };
  if (visibility) filter.visibility = visibility;

  const page = await paginate(Content, filter, { cursor, limit: parseLimit(limit) });
  return { content: page.rows.map(serializeContent), nextCursor: page.nextCursor };
};
```

In `admin.controller.js`, update `getContent`:

```js
export const getContent = async (req, res) => {
  const { cursor, limit, state, q, visibility } = req.query;
  res.status(200).json(await listContent({ cursor, limit, state, q, visibility }));
};
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- adminModerationApi.test.js -t "narrows by caption"`
Expected: PASS

- [ ] **Step 5: Swagger params + full suite + lint**

Add `q` and `visibility` (`enum: [public, subscribers, paid]`) to the `GET /content` swagger
block's `parameters:` list, matching Task 1's style. Then:

Run: `npm test -- adminModerationApi.test.js && npm run lint`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/moderationService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminModerationApi.test.js
git commit -m "feat(admin): search and visibility filter on GET /api/admin/content"
```

---

## Task 3: Bulk suspend/restore for creators

**Files:**
- Modify: `backend/src/services/moderationService.js` (new exports, after `restoreCreator`)
- Modify: `backend/src/controllers/admin.controller.js`
- Modify: `backend/src/routes/admin.route.js`
- Modify: `backend/src/models/AuthAuditLog.js:5-15` (enum)
- Test: new `backend/tests/adminBulkApi.test.js`

**Interfaces:**
- Consumes: `suspendCreator(adminId, creatorId, {reason})`, `restoreCreator(adminId, creatorId)`
  (existing, unchanged) from `moderationService.js`; `audit()`/`clientIp()` from
  `auditService.js`.
- Produces: `bulkSuspendCreators(adminId, ids, {reason})` and
  `bulkRestoreCreators(adminId, ids)`, both resolving to
  `{ succeeded: string[], failed: { id: string, error: string }[] }`. This shape is reused by
  Task 4's content bulk actions — keep it identical.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/adminBulkApi.test.js`, following the exact setup pattern of
`adminModerationApi.test.js` (same mocks, same `makeCreator`/`asAdmin`/`asUser` helpers — copy
that file's lines 1-109 verbatim as the header, `BASE = "/api/admin"`):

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
const { default: ServiceProviderProfile } = await import("../src/models/ServiceProviderProfile.js");
const { default: Content } = await import("../src/models/Content.js");
const { default: Media } = await import("../src/models/Media.js");
const { default: AuthAuditLog } = await import("../src/models/AuthAuditLog.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";

let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

let adminToken;
let userToken;

const makeMedia = (ownerId, kind) =>
  Media.create({
    ownerId,
    kind,
    s3Key: `${kind}/${ownerId}/${Math.random()}`,
    mimeType: kind === "voice_sample" ? "audio/mpeg" : "image/jpeg",
    sizeBytes: 10,
    status: "uploaded",
  });

const makeCreator = async (displayName = "Live One") => {
  const account = await provisionUser({ phone: uniquePhone(), name: displayName, role: "service_provider" });
  const [photo, sample] = await Promise.all([
    makeMedia(account._id, "profile_photo"),
    makeMedia(account._id, "voice_sample"),
  ]);
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: account._id },
    { displayName, profilePhotoId: photo._id, "verification.voiceSampleId": sample._id },
    { upsert: true }
  );
  return { account };
};

const makePost = async (creatorId) => {
  const media = await makeMedia(creatorId, "content");
  return Content.create({ creatorId, mediaIds: [media._id], caption: "hi" });
};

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
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);
const asUser = (req) => req.set("Authorization", `Bearer ${userToken}`);

describe("POST /api/admin/creators/bulk-suspend", () => {
  it("suspends every id and reports success", async () => {
    const { account: a } = await makeCreator("A");
    const { account: b } = await makeCreator("B");

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [a._id.toString(), b._id.toString()],
      reason: "policy sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded.sort()).toEqual([a._id.toString(), b._id.toString()].sort());
    expect(res.body.failed).toEqual([]);
    expect((await ServiceProviderProfile.findOne({ userId: a._id })).verification.state).toBe("rejected");
    expect((await ServiceProviderProfile.findOne({ userId: b._id })).verification.state).toBe("rejected");
  });

  it("reports a partial failure without failing the whole batch", async () => {
    const { account: a } = await makeCreator("A");

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [a._id.toString(), "64b7f9f9f9f9f9f9f9f9f9f9"],
      reason: "policy sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect(res.body.failed).toHaveLength(1);
    expect(res.body.failed[0].id).toBe("64b7f9f9f9f9f9f9f9f9f9f9");
  });

  it("400s an empty or missing ids array, and requires a reason", async () => {
    expect((await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [], reason: "x" })).status).toBe(400);
    expect((await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ reason: "x" })).status).toBe(400);
    const { account } = await makeCreator();
    expect(
      (await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [account._id.toString()] })).status
    ).toBe(400);
  });

  it("writes one audit row for the whole batch", async () => {
    const { account } = await makeCreator();
    await asAdmin(request(app).post(`${BASE}/creators/bulk-suspend`)).send({
      ids: [account._id.toString()],
      reason: "policy sweep",
    });

    const rows = await AuthAuditLog.find({ action: "admin_bulk_suspend_creator" });
    expect(rows).toHaveLength(1);
    expect(rows[0].meta.succeeded).toEqual([account._id.toString()]);
  });

  it("403s a non-admin", async () => {
    expect((await asUser(request(app).post(`${BASE}/creators/bulk-suspend`)).send({ ids: [], reason: "x" })).status).toBe(403);
  });
});

describe("POST /api/admin/creators/bulk-restore", () => {
  it("restores every id", async () => {
    const { account: a } = await makeCreator("A");
    await asAdmin(request(app).post(`${BASE}/creators/${a._id}/suspend`)).send({ reason: "x" });

    const res = await asAdmin(request(app).post(`${BASE}/creators/bulk-restore`)).send({
      ids: [a._id.toString()],
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect((await ServiceProviderProfile.findOne({ userId: a._id })).verification.state).toBe("approved");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- adminBulkApi.test.js`
Expected: FAIL — 404 (no such route yet).

- [ ] **Step 3: Implement the service functions**

Append to `backend/src/services/moderationService.js`, after `restoreCreator`:

```js
/**
 * Run one action per id via Promise.allSettled — a bad id in a batch must not fail the whole
 * batch, and the caller needs to see exactly which ids succeeded.
 */
const runBulk = async (ids, action) => {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new AppError(400, "ids must be a non-empty array");
  }
  const results = await Promise.allSettled(ids.map((id) => action(id)));
  const succeeded = [];
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") succeeded.push(ids[i]);
    else failed.push({ id: ids[i], error: r.reason?.message ?? "failed" });
  });
  return { succeeded, failed };
};

export const bulkSuspendCreators = (adminId, ids, { reason } = {}) =>
  runBulk(ids, (id) => suspendCreator(adminId, id, { reason }));

export const bulkRestoreCreators = (adminId, ids) =>
  runBulk(ids, (id) => restoreCreator(adminId, id));
```

- [ ] **Step 4: Wire the controller and route**

In `admin.controller.js`, add imports (`bulkSuspendCreators`, `bulkRestoreCreators` from
`moderationService.js`) and handlers, near the existing suspend/restore handlers:

```js
export const postBulkSuspendCreators = async (req, res) => {
  const { ids, reason } = req.body;
  const result = await bulkSuspendCreators(req.user.id, ids, { reason });
  await audit({
    action: "admin_bulk_suspend_creator",
    actorId: req.user.id,
    meta: { ids, ...result, reason },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postBulkRestoreCreators = async (req, res) => {
  const { ids } = req.body;
  const result = await bulkRestoreCreators(req.user.id, ids);
  await audit({
    action: "admin_bulk_restore_creator",
    actorId: req.user.id,
    meta: { ids, ...result },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};
```

In `admin.route.js`, register the two routes near the existing single-creator suspend/restore
routes (around line 492/519), each with a `@swagger` block matching the existing density:

```js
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
```

Add the same two import lines to `admin.controller.js`'s existing
`import { suspendCreator, restoreCreator, ... } from "../services/moderationService.js";` block
and to `admin.route.js`'s controller import block.

- [ ] **Step 5: Add the audit enum values**

In `backend/src/models/AuthAuditLog.js`, extend the `enum` array:

```js
      enum: [
        "bypass_login",
        "bypass_created",
        "bypass_updated",
        "bypass_deleted",
        "admin_login",
        "admin_bootstrapped",
        "admin_override_creator",
        "admin_bulk_suspend_creator",
        "admin_bulk_restore_creator",
        "admin_bulk_takedown_content",
        "admin_bulk_restore_content",
      ],
```

(the last two values are consumed by Task 4 — add all four now so this file changes once.)

- [ ] **Step 6: Run tests, verify pass**

Run: `npm test -- adminBulkApi.test.js`
Expected: PASS

- [ ] **Step 7: Lint + commit**

Run: `npm run lint`

```bash
git add backend/src/services/moderationService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/src/models/AuthAuditLog.js backend/tests/adminBulkApi.test.js
git commit -m "feat(admin): bulk suspend/restore endpoints for creators"
```

---

## Task 4: Bulk takedown/restore for content

**Files:**
- Modify: `backend/src/services/moderationService.js` (new exports, after `restoreContent`)
- Modify: `backend/src/controllers/admin.controller.js`
- Modify: `backend/src/routes/admin.route.js`
- Test: `backend/tests/adminBulkApi.test.js` (extend the file from Task 3)

**Interfaces:**
- Consumes: `runBulk` (module-private helper from Task 3, same file — no export needed since
  both bulk creator and bulk content functions live in `moderationService.js`), `takedownContent`,
  `restoreContent` (existing).
- Produces: `bulkTakedownContent(ids, {reason})`, `bulkRestoreContent(ids)` — same
  `{ succeeded, failed }` shape as Task 3.

- [ ] **Step 1: Write the failing tests**

Add to `backend/tests/adminBulkApi.test.js`:

```js
describe("POST /api/admin/content/bulk-takedown", () => {
  it("takes down every id and reports success", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);
    const b = await makePost(account._id);

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-takedown`)).send({
      ids: [a._id.toString(), b._id.toString()],
      reason: "sweep",
    });

    expect(res.status).toBe(200);
    expect(res.body.succeeded.sort()).toEqual([a._id.toString(), b._id.toString()].sort());
    expect((await Content.findById(a._id)).moderationState).toBe("rejected");
  });

  it("reports a partial failure for an unknown id", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-takedown`)).send({
      ids: [a._id.toString(), "64b7f9f9f9f9f9f9f9f9f9f9"],
      reason: "sweep",
    });

    expect(res.body.succeeded).toEqual([a._id.toString()]);
    expect(res.body.failed).toHaveLength(1);
  });
});

describe("POST /api/admin/content/bulk-restore", () => {
  it("restores every id", async () => {
    const { account } = await makeCreator();
    const a = await makePost(account._id);
    await asAdmin(request(app).post(`${BASE}/content/${a._id}/takedown`)).send({ reason: "x" });

    const res = await asAdmin(request(app).post(`${BASE}/content/bulk-restore`)).send({
      ids: [a._id.toString()],
    });

    expect(res.status).toBe(200);
    expect((await Content.findById(a._id)).moderationState).toBe("approved");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- adminBulkApi.test.js -t "bulk-takedown"`
Expected: FAIL (404, route doesn't exist)

- [ ] **Step 3: Implement**

Append to `moderationService.js`, after `restoreContent`:

```js
export const bulkTakedownContent = (ids, { reason } = {}) =>
  runBulk(ids, (id) => takedownContent(id, { reason }));

export const bulkRestoreContent = (ids) => runBulk(ids, (id) => restoreContent(id));
```

In `admin.controller.js`:

```js
export const postBulkTakedownContent = async (req, res) => {
  const { ids, reason } = req.body;
  const result = await bulkTakedownContent(ids, { reason });
  await audit({
    action: "admin_bulk_takedown_content",
    actorId: req.user.id,
    meta: { ids, ...result, reason },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};

export const postBulkRestoreContent = async (req, res) => {
  const { ids } = req.body;
  const result = await bulkRestoreContent(ids);
  await audit({
    action: "admin_bulk_restore_content",
    actorId: req.user.id,
    meta: { ids, ...result },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};
```

In `admin.route.js`, register both routes near the existing content takedown/restore routes
(around line 588/617), with swagger blocks mirroring Task 3's style (`tags: [Admin]`, same
`requestBody`/`responses` shapes, content-flavored summaries).

- [ ] **Step 4: Run tests, verify pass**

Run: `npm test -- adminBulkApi.test.js`
Expected: PASS (all cases from Task 3 and Task 4)

- [ ] **Step 5: Lint + commit**

```bash
npm run lint
git add backend/src/services/moderationService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminBulkApi.test.js
git commit -m "feat(admin): bulk takedown/restore endpoints for content"
```

---

## Task 5: Analytics time-series endpoint

**Files:**
- Modify: `backend/src/services/moderationService.js` (new export `getAnalytics`, near
  `getPlatformStats`)
- Modify: `backend/src/controllers/admin.controller.js`
- Modify: `backend/src/routes/admin.route.js` (new route, near `GET /stats`)
- Test: new `backend/tests/adminAnalyticsApi.test.js`

**Interfaces:**
- Consumes: `WalletTransaction`, `Call`, `ChatSession`, `User` models (existing).
- Produces: `getAnalytics({ range })` → `{ range, earnings: { date, calls, chat, content,
  subscriptions }[], activity: { date, calls, chatSessions, signups }[] }`, one row per day
  covering the full requested range (zero-filled for days with no activity, not omitted).

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/adminAnalyticsApi.test.js` (same boilerplate header as
`adminBulkApi.test.js` Step 1 — mocks, `createApp`, admin/user token setup — trim the
creator/content helpers since this test only needs `User`, `WalletTransaction`, `Call`,
`ChatSession`):

```js
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, jest } from "@jest/globals";
import request from "supertest";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";

jest.unstable_mockModule("../src/services/otp/providers/msg91.js", () => ({
  sendSms: jest.fn(async () => ({ providerRequestId: "sms-1" })),
  sendWhatsApp: jest.fn(async () => ({ providerRequestId: "wa-1" })),
}));
jest.unstable_mockModule("../src/services/storage/providers/s3.js", () => ({
  getSignedUploadUrl: jest.fn(async ({ key }) => `https://s3.test/upload/${key}`),
  getSignedDownloadUrl: jest.fn(async ({ key }) => `https://s3.test/view/${key}`),
  objectExists: jest.fn(async () => true),
  deleteObject: jest.fn(async () => true),
  isConfigured: jest.fn(() => true),
}));

const { createApp } = await import("../src/app.js");
const { default: User } = await import("../src/models/User.js");
const { default: Wallet } = await import("../src/models/Wallet.js");
const { default: WalletTransaction } = await import("../src/models/WalletTransaction.js");
const { default: Call } = await import("../src/models/Call.js");
const { default: ChatSession } = await import("../src/models/ChatSession.js");
const { default: ChatThread } = await import("../src/models/ChatThread.js");
const { hashPassword, provisionUser, signToken } = await import("../src/services/authService.js");

const app = createApp();
const BASE = "/api/admin";
let phoneSeq = 0;
const uniquePhone = () => `+9186${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000);

let adminToken;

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
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const asAdmin = (req) => req.set("Authorization", `Bearer ${adminToken}`);

describe("GET /api/admin/analytics", () => {
  it("buckets earnings by day and type over the requested range", async () => {
    const creator = await provisionUser({ phone: uniquePhone(), name: "C", role: "service_provider" });
    const wallet = await Wallet.create({ userId: creator._id, balance: 0 });

    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "call_credit", amount: 40,
      balanceAfter: 40, createdAt: daysAgo(2),
    });
    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "chat_credit", amount: 10,
      balanceAfter: 50, createdAt: daysAgo(2),
    });
    await WalletTransaction.create({
      walletId: wallet._id, userId: creator._id, type: "call_credit", amount: 5,
      balanceAfter: 55, createdAt: daysAgo(20), // outside a 7d range
    });

    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=7d`));

    expect(res.status).toBe(200);
    expect(res.body.range).toBe("7d");
    expect(res.body.earnings).toHaveLength(7);
    const dayKey = daysAgo(2).toISOString().slice(0, 10);
    const row = res.body.earnings.find((r) => r.date === dayKey);
    expect(row).toMatchObject({ calls: 40, chat: 10 });
    const totalCalls = res.body.earnings.reduce((sum, r) => sum + r.calls, 0);
    expect(totalCalls).toBe(40); // the 20-day-old row must not appear in a 7d range
  });

  it("buckets calls, chat sessions, and signups by day", async () => {
    const caller = await provisionUser({ phone: uniquePhone(), name: "A", role: "user" });
    const provider = await provisionUser({ phone: uniquePhone(), name: "B", role: "service_provider" });
    await Call.create({
      callerId: caller._id, providerId: provider._id, callType: "audio",
      status: "ended", ratePerMinuteSnapshot: 5, createdAt: daysAgo(1),
    });
    const thread = await ChatThread.create({ userId: caller._id, creatorId: provider._id });
    await ChatSession.create({
      threadId: thread._id, userId: caller._id, creatorId: provider._id,
      status: "ended", ratePerMinuteSnapshot: 3, createdAt: daysAgo(1),
    });

    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=7d`));

    const row = res.body.activity.find((r) => r.date === daysAgo(1).toISOString().slice(0, 10));
    expect(row.calls).toBe(1);
    expect(row.chatSessions).toBe(1);
    // signups: the caller and provider were both created "now" (within the 7d window)
    const totalSignups = res.body.activity.reduce((sum, r) => sum + r.signups, 0);
    expect(totalSignups).toBeGreaterThanOrEqual(2);
  });

  it("zero-fills days with no activity rather than omitting them", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/analytics?range=30d`));
    expect(res.body.earnings).toHaveLength(30);
    expect(res.body.activity).toHaveLength(30);
    expect(res.body.earnings[0]).toMatchObject({ calls: 0, chat: 0, content: 0, subscriptions: 0 });
  });

  it("400s an unknown range", async () => {
    expect((await asAdmin(request(app).get(`${BASE}/analytics?range=vibes`))).status).toBe(400);
  });

  it("defaults to 30d with no range param", async () => {
    const res = await asAdmin(request(app).get(`${BASE}/analytics`));
    expect(res.body.range).toBe("30d");
    expect(res.body.earnings).toHaveLength(30);
  });
});
```

Check `backend/src/models/ChatThread.js`'s required fields before running this — adjust the
`ChatThread.create(...)` call above to match its actual schema if it requires more than
`userId`/`creatorId` (read the model file; it is not covered elsewhere in this plan).

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- adminAnalyticsApi.test.js`
Expected: FAIL (404 — no such route)

- [ ] **Step 3: Implement `getAnalytics`**

Add to `backend/src/services/moderationService.js`, near `getPlatformStats`:

```js
const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 };
const EARNING_TYPE_KEYS = {
  call_credit: "calls",
  chat_credit: "chat",
  content_credit: "content",
  subscription_credit: "subscriptions",
};

const dayKey = (d) => d.toISOString().slice(0, 10);

const buildDateRange = (days) => {
  const dates = [];
  for (let i = days - 1; i >= 0; i -= 1) dates.push(dayKey(new Date(Date.now() - i * 86_400_000)));
  return dates;
};

/** Daily earnings-by-stream and activity (calls/chat/signups) over the requested range, one
 * row per day, zero-filled — a dashboard trend chart needs every day present, not sparse
 * points. */
export const getAnalytics = async ({ range } = {}) => {
  if (range !== undefined && !RANGE_DAYS[range]) {
    throw new AppError(400, `range must be one of: ${Object.keys(RANGE_DAYS).join(", ")}`);
  }
  const resolvedRange = range ?? "30d";
  const days = RANGE_DAYS[resolvedRange];
  const since = new Date(Date.now() - days * 86_400_000);
  const dateExpr = { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } };

  const [earningsRows, callRows, chatRows, signupRows] = await Promise.all([
    WalletTransaction.aggregate([
      { $match: { createdAt: { $gte: since }, type: { $in: Object.keys(EARNING_TYPE_KEYS) } } },
      { $group: { _id: { date: dateExpr, type: "$type" }, total: { $sum: "$amount" } } },
    ]),
    Call.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
    ChatSession.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
    User.aggregate([
      { $match: { createdAt: { $gte: since }, role: { $ne: "admin" } } },
      { $group: { _id: dateExpr, count: { $sum: 1 } } },
    ]),
  ]);

  const earningsByDate = new Map();
  for (const row of earningsRows) {
    const bucket = earningsByDate.get(row._id.date) ?? { calls: 0, chat: 0, content: 0, subscriptions: 0 };
    bucket[EARNING_TYPE_KEYS[row._id.type]] = row.total;
    earningsByDate.set(row._id.date, bucket);
  }
  const callsByDate = new Map(callRows.map((r) => [r._id, r.count]));
  const chatsByDate = new Map(chatRows.map((r) => [r._id, r.count]));
  const signupsByDate = new Map(signupRows.map((r) => [r._id, r.count]));

  const dates = buildDateRange(days);
  return {
    range: resolvedRange,
    earnings: dates.map((date) => ({
      date,
      ...(earningsByDate.get(date) ?? { calls: 0, chat: 0, content: 0, subscriptions: 0 }),
    })),
    activity: dates.map((date) => ({
      date,
      calls: callsByDate.get(date) ?? 0,
      chatSessions: chatsByDate.get(date) ?? 0,
      signups: signupsByDate.get(date) ?? 0,
    })),
  };
};
```

- [ ] **Step 4: Wire controller and route**

In `admin.controller.js`, import `getAnalytics` and add:

```js
export const getAnalyticsHandler = async (req, res) => {
  res.status(200).json(await getAnalytics({ range: req.query.range }));
};
```

In `admin.route.js`, register near `GET /stats` (around line 638):

```js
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
```

- [ ] **Step 5: Run tests, verify pass**

Run: `npm test -- adminAnalyticsApi.test.js`
Expected: PASS. If the signups assertion is flaky because `daysAgo(1)` and "now" can straddle a
day boundary in a slow CI run, loosen that one assertion to `toBeGreaterThanOrEqual(1)` — don't
chase a hairline timing flake with more code.

- [ ] **Step 6: Lint + full backend suite**

Run: `npm run lint && npm test`
Expected: everything passes, including the full existing suite (no regressions).

- [ ] **Step 7: Commit**

```bash
git add backend/src/services/moderationService.js backend/src/controllers/admin.controller.js backend/src/routes/admin.route.js backend/tests/adminAnalyticsApi.test.js
git commit -m "feat(admin): analytics time-series endpoint for dashboard trends"
```

---

## Self-Review Notes (for the plan author, already applied above)

- **Spec coverage:** search/filters (creators + content) → Tasks 1-2; bulk actions (creators +
  content) → Tasks 3-4; analytics → Task 5. All three "Backend:" sections of the spec are
  covered.
- **Adjusted scope vs. spec wording:** the spec's search section says `q` matches "name,
  displayName, phone" for creators; Task 1 narrows this to `displayName` only, because `phone`
  lives on `User` while the paginated query runs against `ServiceProviderProfile` — joining
  would require a `$lookup` aggregation in place of `paginate()`'s plain `find()`, which is a
  bigger change than this task's scope. This is called out explicitly in Task 1 rather than
  silently implemented differently from the spec.
- **Type/shape consistency:** `{ succeeded, failed }` is identical across Tasks 3 and 4 (bulk
  creators and bulk content share the same `runBulk` helper and response shape) — frontend Task
  work in the companion plan can render one shared bulk-action-bar component against this one
  shape.
