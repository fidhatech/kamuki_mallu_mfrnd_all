# Time-Sensitive Creator Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a service provider define time-of-day pricing slots (same schedule every day) that
override their flat per-minute rates during specific windows, with every existing billing/access
call site picking this up automatically through the one place rate is already resolved.

**Architecture:** A new pure-function service (`pricingScheduleService.js`) owns slot validation
and rate resolution. `ServiceProviderProfile.pricing` gains a `timeSlots` array. `accessService`'s
one rate-lookup line switches from a direct `profile.pricing[field]` read to
`resolveRate(profile, field)` — since every call/chat session snapshots its billing rate from
`accessService`'s verdict (never from a direct profile read), this single change makes the whole
system time-aware with no other call site touched.

**Tech Stack:** Node.js/Express 5 (ES modules), Mongoose, Jest (no replica-set needed — nothing
here runs in a transaction).

**Spec:** `.claude/docs/superpowers/specs/2026-09-13-time-sensitive-pricing-design.md`

## Global Constraints

- Slots are UTC minute-of-day (0-1439 start, 1-1440 end), same schedule every day — no
  per-day-of-week variation, no per-creator timezone (documented known gap).
- `subscriptionWeekly` is never time-sliced.
- Credits are integers everywhere — a slot's `audioPerMinute`/`videoPerMinute`/`chatPerMinute`,
  if present, must be a non-negative integer, validated at the API boundary (same rule
  `updatePricing` already enforces for the base fields).
- Slots must not overlap; adjacency (`endMinute === nextSlot.startMinute`) is allowed.
- This is creator-self-service only — the admin pricing override endpoint is not extended to
  touch `timeSlots`.
- The rate is resolved once, at session start, inside `accessService.canAccess` — never
  re-resolved mid-session. This preserves the existing "a mid-session price change never
  applies to a session in progress" invariant with no new code.

---

## Task 1: `pricingScheduleService` — validation and rate resolution

**Files:**
- Create: `backend/src/services/pricingScheduleService.js`
- Test: `backend/tests/pricingScheduleService.test.js`

**Interfaces:**
- Produces: `MINUTES_PER_DAY` (constant, 1440), `validateTimeSlots(slots)` → normalized
  (sorted-by-`startMinute`) array or throws `AppError(400, ...)`, `resolveRate(profile, field,
  at = new Date())` → number, reading `profile.pricing.timeSlots` and `profile.pricing[field]`.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/pricingScheduleService.test.js`:

```js
import { describe, it, expect } from "@jest/globals";
import { validateTimeSlots, resolveRate } from "../src/services/pricingScheduleService.js";
import { AppError } from "../src/utils/AppError.js";

describe("validateTimeSlots", () => {
  it("accepts an empty array", () => {
    expect(validateTimeSlots([])).toEqual([]);
  });

  it("accepts a valid non-overlapping set and sorts it", () => {
    const result = validateTimeSlots([
      { startMinute: 600, endMinute: 720, videoPerMinute: 20 },
      { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
    ]);
    expect(result.map((s) => s.startMinute)).toEqual([0, 600]);
  });

  it("allows adjacent slots (end === next start)", () => {
    expect(() =>
      validateTimeSlots([
        { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
        { startMinute: 600, endMinute: 1440, audioPerMinute: 8 },
      ])
    ).not.toThrow();
  });

  it("rejects overlapping slots", () => {
    expect(() =>
      validateTimeSlots([
        { startMinute: 0, endMinute: 700, audioPerMinute: 5 },
        { startMinute: 600, endMinute: 1440, audioPerMinute: 8 },
      ])
    ).toThrow(AppError);
  });

  it("rejects startMinute >= endMinute", () => {
    expect(() => validateTimeSlots([{ startMinute: 700, endMinute: 700 }])).toThrow(AppError);
    expect(() => validateTimeSlots([{ startMinute: 800, endMinute: 700 }])).toThrow(AppError);
  });

  it("rejects out-of-range minutes", () => {
    expect(() => validateTimeSlots([{ startMinute: -1, endMinute: 100 }])).toThrow(AppError);
    expect(() => validateTimeSlots([{ startMinute: 0, endMinute: 1441 }])).toThrow(AppError);
  });

  it("rejects a fractional or negative slot rate", () => {
    expect(() =>
      validateTimeSlots([{ startMinute: 0, endMinute: 100, audioPerMinute: 2.5 }])
    ).toThrow(AppError);
    expect(() =>
      validateTimeSlots([{ startMinute: 0, endMinute: 100, videoPerMinute: -1 }])
    ).toThrow(AppError);
  });

  it("rejects a non-array", () => {
    expect(() => validateTimeSlots("nope")).toThrow(AppError);
    expect(() => validateTimeSlots(undefined)).toThrow(AppError);
  });
});

describe("resolveRate", () => {
  const profile = {
    pricing: {
      audioPerMinute: 10,
      videoPerMinute: 10,
      chatPerMinute: 10,
      timeSlots: [
        { startMinute: 600, endMinute: 720, videoPerMinute: 25 }, // 10:00-12:00 UTC
      ],
    },
  };

  it("returns the slot rate inside the window", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 10, 30)); // 10:30 UTC
    expect(resolveRate(profile, "videoPerMinute", at)).toBe(25);
  });

  it("returns the base rate outside the window", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 13, 0)); // 13:00 UTC
    expect(resolveRate(profile, "videoPerMinute", at)).toBe(10);
  });

  it("returns the base rate for a stream the slot didn't override", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 10, 30));
    expect(resolveRate(profile, "audioPerMinute", at)).toBe(10);
  });

  it("is inclusive of startMinute and exclusive of endMinute", () => {
    const atStart = new Date(Date.UTC(2026, 0, 1, 10, 0)); // exactly 10:00
    const atEnd = new Date(Date.UTC(2026, 0, 1, 12, 0)); // exactly 12:00
    expect(resolveRate(profile, "videoPerMinute", atStart)).toBe(25);
    expect(resolveRate(profile, "videoPerMinute", atEnd)).toBe(10);
  });

  it("falls back to the base rate when there are no slots at all", () => {
    const bare = { pricing: { audioPerMinute: 7, timeSlots: [] } };
    expect(resolveRate(bare, "audioPerMinute", new Date())).toBe(7);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- pricingScheduleService.test.js`
Expected: FAIL — module doesn't exist yet.

- [ ] **Step 3: Implement**

Create `backend/src/services/pricingScheduleService.js`:

```js
import { AppError } from "../utils/AppError.js";

export const MINUTES_PER_DAY = 1440;
const RATE_FIELDS = ["audioPerMinute", "videoPerMinute", "chatPerMinute"];

/**
 * Validates a creator's time-slot schedule and returns a normalized (sorted) copy. Slots are
 * the same every day (UTC minute-of-day, 0-1439 start / 1-1440 end) and must not overlap —
 * adjacency (one slot's endMinute equal to the next slot's startMinute) is fine.
 */
export const validateTimeSlots = (slots) => {
  if (!Array.isArray(slots)) {
    throw new AppError(400, "timeSlots must be an array");
  }

  const normalized = slots.map((slot, i) => {
    if (
      !Number.isInteger(slot?.startMinute) ||
      slot.startMinute < 0 ||
      slot.startMinute >= MINUTES_PER_DAY
    ) {
      throw new AppError(400, `timeSlots[${i}].startMinute must be an integer in [0, 1439]`);
    }
    if (
      !Number.isInteger(slot?.endMinute) ||
      slot.endMinute <= slot.startMinute ||
      slot.endMinute > MINUTES_PER_DAY
    ) {
      throw new AppError(
        400,
        `timeSlots[${i}].endMinute must be an integer greater than startMinute and at most 1440`
      );
    }

    const normalizedSlot = { startMinute: slot.startMinute, endMinute: slot.endMinute };
    for (const field of RATE_FIELDS) {
      if (slot[field] === undefined) continue;
      if (!Number.isInteger(slot[field]) || slot[field] < 0) {
        throw new AppError(400, `timeSlots[${i}].${field} must be a non-negative integer`);
      }
      normalizedSlot[field] = slot[field];
    }
    return normalizedSlot;
  });

  normalized.sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].startMinute < normalized[i - 1].endMinute) {
      throw new AppError(400, "timeSlots must not overlap");
    }
  }

  return normalized;
};

/**
 * The rate for `field` that applies at `at` (defaults to now): whichever slot's window
 * contains the current UTC minute-of-day and overrides that field, else the creator's base
 * `pricing[field]`. Slots are validated non-overlapping, so at most one can match.
 */
export const resolveRate = (profile, field, at = new Date()) => {
  const minuteOfDay = at.getUTCHours() * 60 + at.getUTCMinutes();
  const slots = profile.pricing.timeSlots ?? [];
  const match = slots.find(
    (slot) =>
      minuteOfDay >= slot.startMinute && minuteOfDay < slot.endMinute && slot[field] !== undefined
  );
  return match ? match[field] : profile.pricing[field];
};
```

- [ ] **Step 4: Run to verify pass**

Run: `npm test -- pricingScheduleService.test.js`
Expected: PASS (all cases)

- [ ] **Step 5: Lint + commit**

```bash
npm run lint
git add backend/src/services/pricingScheduleService.js backend/tests/pricingScheduleService.test.js
git commit -m "feat(pricing): time-slot validation and rate resolution"
```

---

## Task 2: Schema — add `pricing.timeSlots` to `ServiceProviderProfile`

**Files:**
- Modify: `backend/src/models/ServiceProviderProfile.js:28-33`

**Interfaces:**
- Produces: `profile.pricing.timeSlots` — array of `{ startMinute, endMinute, audioPerMinute?,
  videoPerMinute?, chatPerMinute? }`, default `[]`, consumed by Task 1's `resolveRate` and
  Task 3's `updatePricingSchedule`.

- [ ] **Step 1: Add the subdocument array**

In `ServiceProviderProfile.js`, replace the `pricing: {...}` block:

```js
    pricing: {
      audioPerMinute: { type: Number, default: 0, min: 0 },
      videoPerMinute: { type: Number, default: 0, min: 0 },
      chatPerMinute: { type: Number, default: 0, min: 0 },
      subscriptionWeekly: { type: Number, default: 0, min: 0 },
      // Same schedule every day, UTC minute-of-day. Business-rule validation (no overlap,
      // integer rates) lives in pricingScheduleService.validateTimeSlots — schema-level
      // constraints alone can't express "no two slots overlap".
      timeSlots: {
        type: [
          {
            _id: false,
            startMinute: { type: Number, required: true, min: 0, max: 1439 },
            endMinute: { type: Number, required: true, min: 1, max: 1440 },
            audioPerMinute: { type: Number, min: 0 },
            videoPerMinute: { type: Number, min: 0 },
            chatPerMinute: { type: Number, min: 0 },
          },
        ],
        default: [],
      },
    },
```

- [ ] **Step 2: Verify no existing test breaks**

Run: `npm test -- adminModerationApi.test.js accessService.test.js providerProfileApi.test.js`
(adjust the last name if the actual provider-profile API test file is named differently —
check `ls backend/tests/ | grep -i provider` first)
Expected: all still PASS (additive schema change, default `[]`, no existing serializer reads
this field yet so nothing regresses).

- [ ] **Step 3: Commit**

```bash
git add backend/src/models/ServiceProviderProfile.js
git commit -m "feat(pricing): add timeSlots to ServiceProviderProfile.pricing schema"
```

---

## Task 3: `providerProfileService.updatePricingSchedule` + serializer

**Files:**
- Modify: `backend/src/services/providerProfileService.js`

**Interfaces:**
- Consumes: `validateTimeSlots` from `pricingScheduleService.js` (Task 1).
- Produces: `updatePricingSchedule(userId, { timeSlots })` → same `serializeOwnProfile` shape as
  every other provider update function, now with `pricing.timeSlots` populated.

- [ ] **Step 1: Write the failing test**

Add to whichever existing test file covers `providerProfileService`/`/api/provider/me/pricing`
(check `ls backend/tests/ | grep -i provider` and use that file's existing header/helpers —
likely `providerProfileApi.test.js` or similar):

```js
describe("PATCH /api/provider/me/pricing-schedule", () => {
  it("persists slots and round-trips them via GET /me", async () => {
    const res = await asProvider(
      request(app).patch(`${BASE}/me/pricing-schedule`)
    ).send({
      timeSlots: [{ startMinute: 600, endMinute: 720, videoPerMinute: 25 }],
    });

    expect(res.status).toBe(200);
    expect(res.body.pricing.timeSlots).toEqual([
      { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
    ]);

    const me = await asProvider(request(app).get(`${BASE}/me`));
    expect(me.body.pricing.timeSlots).toEqual([
      { startMinute: 600, endMinute: 720, videoPerMinute: 25 },
    ]);
  });

  it("clears the schedule with an empty array", async () => {
    await asProvider(request(app).patch(`${BASE}/me/pricing-schedule`)).send({
      timeSlots: [{ startMinute: 0, endMinute: 100, audioPerMinute: 5 }],
    });
    const res = await asProvider(request(app).patch(`${BASE}/me/pricing-schedule`)).send({
      timeSlots: [],
    });
    expect(res.body.pricing.timeSlots).toEqual([]);
  });

  it("400s an invalid schedule and requires the timeSlots field", async () => {
    expect(
      (await asProvider(request(app).patch(`${BASE}/me/pricing-schedule`)).send({})).status
    ).toBe(400);
    expect(
      (
        await asProvider(request(app).patch(`${BASE}/me/pricing-schedule`)).send({
          timeSlots: [{ startMinute: 700, endMinute: 700 }],
        })
      ).status
    ).toBe(400);
  });

  it("403s a non-provider", async () => {
    expect(
      (await asUser(request(app).patch(`${BASE}/me/pricing-schedule`)).send({ timeSlots: [] }))
        .status
    ).toBe(403);
  });
});
```

Adapt `asProvider`/`asUser`/`BASE`/`app` to whatever names the existing test file already uses
— read that file's header before writing this block for real, don't guess the helper names.

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- <that test file> -t "pricing-schedule"`
Expected: FAIL (404 — route doesn't exist)

- [ ] **Step 3: Implement the service function**

In `providerProfileService.js`, add the import and function:

```js
import { validateTimeSlots } from "./pricingScheduleService.js";
```

```js
export const updatePricingSchedule = async (userId, body) => {
  if (body.timeSlots === undefined) {
    throw new AppError(400, "provide timeSlots (an array — [] clears the schedule)");
  }
  const normalized = validateTimeSlots(body.timeSlots);

  await getOrCreateProfile(userId);
  const profile = await ServiceProviderProfile.findOneAndUpdate(
    { userId },
    { "pricing.timeSlots": normalized },
    { returnDocument: "after", runValidators: true }
  );

  return serializeOwnProfile(profile, await User.findById(userId));
};
```

Update `serializeOwnProfile`'s `pricing: {...}` block (around line 63-68) to add:

```js
  pricing: {
    audioPerMinute: profile.pricing.audioPerMinute,
    videoPerMinute: profile.pricing.videoPerMinute,
    chatPerMinute: profile.pricing.chatPerMinute,
    subscriptionWeekly: profile.pricing.subscriptionWeekly,
    timeSlots: (profile.pricing.timeSlots ?? []).map((s) => ({
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      ...(s.audioPerMinute !== undefined ? { audioPerMinute: s.audioPerMinute } : {}),
      ...(s.videoPerMinute !== undefined ? { videoPerMinute: s.videoPerMinute } : {}),
      ...(s.chatPerMinute !== undefined ? { chatPerMinute: s.chatPerMinute } : {}),
    })),
  },
```

(explicit per-field spreading, not `{...s.toObject()}`, so a stray Mongoose subdocument `_id` or
internal key never leaks into the API response.)

- [ ] **Step 4: Run to verify pass**

Run: `npm test -- <that test file> -t "pricing-schedule"`
Expected: PASS

- [ ] **Step 5: Lint + commit**

```bash
npm run lint
git add backend/src/services/providerProfileService.js backend/tests/<that test file>
git commit -m "feat(pricing): updatePricingSchedule service function and serializer support"
```

---

## Task 4: Route + controller for `PATCH /api/provider/me/pricing-schedule`

**Files:**
- Modify: `backend/src/controllers/provider.controller.js`
- Modify: `backend/src/routes/provider.route.js`

**Interfaces:**
- Consumes: `updatePricingSchedule` from `providerProfileService.js` (Task 3).
- Produces: the route itself — Task 3's tests already exercise it, so this task's own
  verification is just "Task 3's tests now pass against the real route" (no new test file).

- [ ] **Step 1: Add the controller**

In `provider.controller.js`, add `updatePricingSchedule` to the existing import from
`../services/providerProfileService.js`, and add:

```js
export const patchPricingSchedule = async (req, res) => {
  res.status(200).json(await updatePricingSchedule(req.user.id, req.body));
};
```

- [ ] **Step 2: Add the route**

In `provider.route.js`, add `patchPricingSchedule` to the controller import block, and register
the route right after the existing `router.patch("/me/pricing", patchPricing);` (line 115),
with a `@swagger` block matching the existing density:

```js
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
```

- [ ] **Step 3: Run Task 3's tests against the real route**

Run: `npm test -- <the test file from Task 3>`
Expected: PASS (this is the first time these tests hit a real route instead of 404ing)

- [ ] **Step 4: Full backend suite + lint**

Run: `npm run lint && npm test`
Expected: everything passes, no regressions.

- [ ] **Step 5: Commit**

```bash
git add backend/src/controllers/provider.controller.js backend/src/routes/provider.route.js
git commit -m "feat(pricing): PATCH /api/provider/me/pricing-schedule endpoint"
```

---

## Task 5: Wire `accessService.canAccess` to time-aware rate resolution

**Files:**
- Modify: `backend/src/services/accessService.js:116`
- Test: `backend/tests/accessService.test.js`

**Interfaces:**
- Consumes: `resolveRate` from `pricingScheduleService.js` (Task 1).
- Produces: no signature change to `canAccess`/`assertAccess` — `verdict.rate` now reflects
  time-slot pricing when applicable. This is the change that makes call/chat billing
  automatically time-aware, since `callHandlers.js:71` and `chatHandlers.js` both snapshot
  `ratePerMinuteSnapshot` from `verdict.rate`.

- [ ] **Step 1: Write the failing test**

Add to `accessService.test.js`, after the existing `makeCreator` helper, extend it to accept a
`timeSlots` option:

```js
const makeCreator = async ({
  verification = "approved",
  access = {},
  availability = {},
  pricing = {},
  timeSlots = [],
} = {}) => {
  const user = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: user._id },
    {
      "verification.state": verification,
      "access.audio": access.audio ?? "open",
      "access.video": access.video ?? "open",
      "access.chat": access.chat ?? "open",
      "availability.acceptingCalls": availability.acceptingCalls ?? true,
      "availability.acceptingChats": availability.acceptingChats ?? true,
      "pricing.audioPerMinute": pricing.audioPerMinute ?? RATE,
      "pricing.videoPerMinute": pricing.videoPerMinute ?? RATE,
      "pricing.chatPerMinute": pricing.chatPerMinute ?? RATE,
      "pricing.subscriptionWeekly": pricing.subscriptionWeekly ?? 100,
      "pricing.timeSlots": timeSlots,
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  return user;
};
```

(this only adds one new field to the existing `findOneAndUpdate` call and one new optional
param — every existing call site that doesn't pass `timeSlots` is unaffected, since it defaults
to `[]`.)

Add a new `describe` block:

```js
describe("canAccess — time-slot pricing", () => {
  it("uses the slot rate inside the window and the base rate outside it", async () => {
    const creator = await makeCreator({
      pricing: { videoPerMinute: 10 },
      timeSlots: [{ startMinute: 600, endMinute: 720, videoPerMinute: 25 }], // 10:00-12:00 UTC
    });
    const user = await makeUser({ balance: 100 });

    jest.useFakeTimers().setSystemTime(new Date(Date.UTC(2026, 0, 1, 10, 30)));
    const inside = await canAccess({ userId: user._id, creatorId: creator._id, feature: "video" });
    expect(inside.rate).toBe(25);

    jest.setSystemTime(new Date(Date.UTC(2026, 0, 1, 13, 0)));
    const outside = await canAccess({ userId: user._id, creatorId: creator._id, feature: "video" });
    expect(outside.rate).toBe(10);

    jest.useRealTimers();
  });
});
```

Import `jest` from `@jest/globals` at the top of the file if it isn't already imported.

- [ ] **Step 2: Run to verify failure**

Run: `npm test -- accessService.test.js -t "time-slot pricing"`
Expected: FAIL — both assertions return `10` (the base rate), since `canAccess` doesn't consult
slots yet.

- [ ] **Step 3: Implement**

In `accessService.js`, add the import:

```js
import { resolveRate } from "./pricingScheduleService.js";
```

Change line 116:

```js
  const rate = config.rateField ? resolveRate(profile, config.rateField) : null;
```

- [ ] **Step 4: Run to verify pass**

Run: `npm test -- accessService.test.js`
Expected: PASS (the new test, and the full existing truth-table suite — this change must not
break any existing case, since `resolveRate` falls back to the exact same `profile.pricing[field]`
read when there are no slots, which is true for every existing test's creators).

- [ ] **Step 5: Full backend suite + lint**

Run: `npm run lint && npm test`
Expected: everything passes — this confirms the billing snapshot path (`callHandlers.js`,
`chatHandlers.js`) is untouched and still correct, since neither file changed.

- [ ] **Step 6: Commit**

```bash
git add backend/src/services/accessService.js backend/tests/accessService.test.js
git commit -m "feat(pricing): accessService resolves time-slot rates, making call/chat billing time-aware"
```

---

## Self-Review Notes (for the plan author, already applied above)

- **Spec coverage:** data model (Task 2), validation + resolution (Task 1), API (Tasks 3-4),
  the one billing choke point (Task 5). All spec sections have a task.
- **Deliberately left open, flagged rather than silently decided:** whether the schedule itself
  (not just the currently-resolved rate) should be exposed on the *public* creator-facing
  endpoint — Task 3 only touches `serializeOwnProfile` (the creator's own view). If the client
  wants the public endpoint to show upcoming price changes too, that's a follow-up task against
  whatever serializer `GET /api/creators/:id` uses — not guessed at here.
- **Type consistency:** `resolveRate(profile, field, at)` in Task 1 is called with exactly that
  signature from Task 5's `accessService.js` change (`resolveRate(profile, config.rateField)`,
  relying on the `at = new Date()` default) — matches.
- **No frontend task in this plan** — the client's request was about the service-provider's own
  ability to set slots, which this plan delivers as a backend API. `test-frontend/` (the
  Switchboard console that exercises every endpoint) is the natural place to add a form for
  this, but it wasn't asked for explicitly and isn't included here — flag to the user once the
  backend lands, rather than silently expanding scope into a frontend task this plan was never
  asked to cover.
