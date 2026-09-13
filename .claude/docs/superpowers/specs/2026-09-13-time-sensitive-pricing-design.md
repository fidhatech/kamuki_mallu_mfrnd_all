# Time-sensitive creator pricing — design

Date: 2026-09-13

## Why

Client request: a service provider should be able to set different per-minute pricing for
different times of day (e.g. a premium rate 10:00-12:00, a different rate the rest of the day),
in addition to their existing flat pricing. Creator-only — admins do not set or override a
creator's time slots (the admin pricing override endpoint is unaffected).

Confirmed scope (two open questions resolved with the client):
- **One schedule, repeated every day** — no per-day-of-week variation in this pass.
- **Slots plus one base rate** — a creator only defines slots for the hours they want special
  pricing; every minute not covered by a slot uses their existing flat `pricing.*` fields as the
  base/default rate. A creator with no slots behaves exactly as today (fully backward
  compatible).

Not in scope: per-creator timezone. Slot boundaries are UTC minute-of-day (0-1439) — there is no
timezone field anywhere in the system today (`User`/`ServiceProviderProfile` are timezone-naive),
and adding one is a separate concern from pricing itself. This is a real limitation (a creator's
"10am" is UTC 10am, not their local 10am) — documented as a known gap, not solved here.

## Data model

`backend/src/models/ServiceProviderProfile.js`, inside the existing `pricing` subdocument, add:

```js
pricing: {
  audioPerMinute: { type: Number, default: 0, min: 0 },
  videoPerMinute: { type: Number, default: 0, min: 0 },
  chatPerMinute: { type: Number, default: 0, min: 0 },
  subscriptionWeekly: { type: Number, default: 0, min: 0 },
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

A slot's per-stream rate fields are optional — a slot that only sets `audioPerMinute` leaves
video/chat at their base rate for that same window. `subscriptionWeekly` is never time-sliced (a
weekly subscription price is not a per-minute rate; time-of-day has no meaning for it).

Slots are stored **sorted by `startMinute`, non-overlapping** — enforced by the service layer
(schema-level constraints alone can't express "no two slots overlap"; see below).

## Service: `backend/src/services/pricingScheduleService.js` (new)

```js
export const MINUTES_PER_DAY = 1440;

/** Validates and returns a normalized (sorted) copy. Throws AppError(400, ...) on any problem. */
export const validateTimeSlots = (slots) => { /* see plan for full implementation */ };

/** The rate for `field` ("audioPerMinute"|"videoPerMinute"|"chatPerMinute") that applies at
 * `at` (defaults to now), reading whichever slot matches, else the base pricing field. */
export const resolveRate = (profile, field, at = new Date()) => { /* see plan */ };
```

Rules `validateTimeSlots` enforces:
- `slots` must be an array (empty array is valid — it means "no special pricing, base rate all
  day", i.e. how to *clear* a schedule).
- Each slot: `startMinute`/`endMinute` integers in `[0, 1440]`, `startMinute < endMinute`.
- Any of `audioPerMinute`/`videoPerMinute`/`chatPerMinute` present on a slot must be a
  non-negative integer (same "credits are whole units" rule `updatePricing` already enforces —
  a fractional or negative slot rate must fail at save time, not at a billing tick).
- No two slots may overlap (after sorting by `startMinute`, each slot's `startMinute` must be
  `>=` the previous slot's `endMinute`).
- A slot may touch the boundary of another (`endMinute === nextSlot.startMinute`) — that is
  adjacency, not overlap, and is allowed (this is how a creator covers back-to-back windows).

`resolveRate(profile, field, at)`:
- Compute `minuteOfDay = at.getUTCHours() * 60 + at.getUTCMinutes()`.
- Find the (at most one, since slots are validated non-overlapping) slot where
  `minuteOfDay >= startMinute && minuteOfDay < endMinute` **and** that slot defines `field`.
- If found, return that value. Otherwise return `profile.pricing[field]` (the base rate) —
  covers both "no slot matches this minute" and "a slot matches but doesn't override this
  particular stream."

## The one call site that must change: `accessService.canAccess`

`backend/src/services/accessService.js:116` currently reads
`const rate = config.rateField ? profile.pricing[config.rateField] : null;` — this is the
**single choke point** for rate: `callHandlers.js:71` and `chatHandlers.js` both snapshot
`ratePerMinuteSnapshot` from `verdict.rate` returned by `canAccess`/`assertAccess`, never from a
direct profile read. Changing this one line makes every consumer (subscription-gate rate hint,
insufficient-balance check, and the call/chat billing snapshot) automatically time-aware:

```js
const rate = config.rateField ? resolveRate(profile, config.rateField) : null;
```

Because the rate is still resolved once, at the moment `canAccess` runs (session start), and
snapshotted from there into `ratePerMinuteSnapshot`, the existing invariant — "a mid-session
price change never applies to a session in progress" — holds automatically for time-slot
boundaries too: a call that starts at 11:59 and crosses into a new slot at 12:00 keeps billing
at its 11:59 snapshot rate for its whole duration, exactly like a flat-rate change mid-call
today. No new mid-session logic needed.

## API

New endpoint, creator-only (same router-level `requireAuth, requireRole("service_provider")`
guard as every other `/api/provider/me/*` route):

`PATCH /api/provider/me/pricing-schedule`
Body: `{ timeSlots: [{ startMinute, endMinute, audioPerMinute?, videoPerMinute?, chatPerMinute? }] }`
(`timeSlots` required, even as `[]`, to clear an existing schedule explicitly rather than
silently no-op on a missing field).
Response: the same `serializeOwnProfile` shape every other provider profile endpoint returns,
with `pricing.timeSlots` now populated.

`serializeOwnProfile` (`providerProfileService.js`) gains `timeSlots: profile.pricing.timeSlots
?? []` inside its existing `pricing: {...}` block. The **public** creator-facing serializer
(whatever `GET /api/creators/:id` uses, outside this plan's file list — check before assuming)
should decide separately whether to expose the schedule to end users so they can see upcoming
price changes; that is a product/UX call for the client, not assumed here. Default to **not**
exposing it publicly in this pass (a user only needs the *current* rate, which `canAccess`
already returns) unless product wants the schedule itself shown — flag this to the user rather
than silently deciding either way.

Admin's pricing override (`adminOverrideService.overrideCreatorPricing` /
`PATCH /api/admin/creators/:id/pricing`) is **not** extended to touch `timeSlots` — this feature
is explicitly creator-self-service only, per the request.

## Testing

- **Unit** (`backend/tests/pricingScheduleService.test.js`, no DB needed — pure functions):
  `validateTimeSlots` accepts a valid non-overlapping set, rejects overlap, rejects
  `start >= end`, rejects a fractional/negative slot rate, accepts empty array, accepts adjacent
  slots (`endMinute === nextSlot.startMinute`). `resolveRate` returns the slot rate inside a
  window, the base rate outside every window, the base rate for a stream a matching slot didn't
  override, and correctly picks the right slot at exact boundary minutes (inclusive start,
  exclusive end).
- **API** (`backend/tests/providerPricingScheduleApi.test.js`): `PATCH
  /api/provider/me/pricing-schedule` persists and round-trips slots via `GET /api/provider/me`;
  400s on invalid input; a `user`-role or anonymous caller gets 403/401.
- **Integration** (extend `backend/tests/accessService.test.js` — "the highest-value test file
  in the repo" per this project's own convention): using `jest.useFakeTimers().setSystemTime(...)`,
  set a creator's base `videoPerMinute` and one time slot's `videoPerMinute`, call `canAccess`
  at a mocked time inside vs. outside the slot, assert `verdict.rate` differs accordingly.

## Known gaps

- No per-creator timezone — slot boundaries are UTC minute-of-day. A creator setting "10:00" is
  setting UTC 10:00, not their own local 10:00. Flag this to the client; adding timezone support
  is a separate, larger change (would need a timezone field on the profile, plus deciding how
  DST transitions affect a fixed minute-of-day schedule).
- Same schedule every day of week (per the confirmed scope) — no Monday-vs-Sunday variation.
- Public exposure of the schedule itself (vs. just the current resolved rate) is left as an
  explicit open question for the client rather than assumed.
