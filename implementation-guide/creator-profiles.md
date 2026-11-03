# Creator Profiles, Discovery & Access — Implementation Guide

Covers `/api/provider/*` (the creator app's own console), `/api/creators/*` (the user app's discovery and profile screens), and `accessService` — the single thing that decides whether any paid interaction is allowed.

Two apps consume this. The sections are marked **[creator app]** and **[user app]**; the section on access verdicts is for both, and it is the important one.

---

## The organising idea

**The creator sets their own terms, per feature.** Audio, video and chat each have their own price and their own access rule, and each can independently be open to anyone with credits or restricted to subscribers. Availability is two more switches the creator flips themselves.

Rather than have every screen re-derive what that adds up to, the backend answers the question directly: for a given user, creator and feature, *can they do this right now, and if not, why not*. Every REST endpoint and every socket handler asks that same service. **The app should never compute this itself** — comparing a balance against a rate in the client will drift from the server the first time a rule changes.

---

## Access verdicts — read this before building any button

A verdict looks like this:

```json
{
  "allowed": false,
  "reason": "subscription_required",
  "requires": "subscription",
  "rate": 12,
  "subscription": null
}
```

| Field | Meaning |
|---|---|
| `allowed` | Whether the action can proceed right now |
| `reason` | `null` when allowed. Otherwise one of the five below |
| `requires` | `"subscription"`, `"credits"`, or `null` — what would fix it |
| `rate` | Credits per minute for this feature, or `null` where the concept doesn't apply |
| `subscription` | The active subscription, if there is one |

The five reasons, **in the order the server evaluates them** — the first failure wins:

| `reason` | What it means | What the button should do |
|---|---|---|
| `creator_unavailable` | Suspended by an admin, or has this feature switched off right now | Disable the button. "Not available right now." Do **not** offer to fix it — there is nothing the user can do |
| `blocked` | Either party has blocked the other | Hide the creator entirely. Never say "you are blocked" — see the note below |
| `subscription_required` | The creator gated this feature behind a subscription | Show the subscribe CTA with `pricing.subscriptionWeekly` |
| `insufficient_balance` | The wallet can't cover one minute at `rate` | Show the top-up CTA. `rate` is what one minute costs |
| — (`allowed: true`) | Go ahead | "Call · {rate}/min" |

The ordering matters to the UI, not just the backend. A blocked user with an empty wallet is told `blocked`, never `insufficient_balance` — **do not sell credits to someone who cannot use them.** Build your rendering as a switch on `reason`, not a chain of your own checks.

> **On `blocked`:** the API deliberately never distinguishes "you blocked them" from "they blocked you". Don't try to infer it. Blocked creators are already filtered out of discovery, so in practice the user app hits this reason only on a stale screen — treat it as "this creator is gone" and navigate back.

---

## [user app] Discovery

### `GET /api/creators`

The home screen. Every creator appears from signup; only those an admin has **suspended** are filtered out, along with anyone either party has blocked (in both directions).

| Query | Values | Notes |
|---|---|---|
| `sort` | `popular` (default) · `new` · `price` · `online` | See the note below on `online` |
| `online` | `true` | Only creators with a live socket |
| `language` | any string | Matches one of the creator's languages, case-insensitive |
| `category` | any string | Same, for categories |
| `maxAudioRate` | number | Audio rate at or below this |
| `hasContent` | `true` | Only creators who have published something |
| `cursor` / `limit` | — | Cursor pagination, max 100 |

```json
{
  "creators": [
    {
      "id": "6a9b8c7d6e5f4a3b2c1d0e9f",
      "name": "Aria",
      "displayName": "Aria",
      "bio": "Voice artist, late nights",
      "gender": "female",
      "age": 26,
      "languages": ["hindi", "english"],
      "categories": ["music"],
      "online": true,
      "busy": false,
      "profilePhotoUrl": "https://...s3...?X-Amz-Signature=...",
      "pricing": { "audioPerMinute": 10, "videoPerMinute": 20, "chatPerMinute": 5, "subscriptionWeekly": 100 },
      "access": { "audio": "open", "video": "subscribers_only", "chat": "open" },
      "availability": { "acceptingCalls": true, "acceptingChats": true },
      "stats": { "subscriberCount": 412, "contentCount": 37 }
    }
  ],
  "nextCursor": "eyJ2Ijo0MTIsImkiOiI2YTli..."
}
```

Notes for the list screen:

- `access` here is the creator's **rule**, not a verdict for you. `"video": "subscribers_only"` means video needs a subscription; it does not tell you whether *you* have one. Use it to draw a lock badge; get the real answer from the profile endpoint before letting someone start something.
- `profilePhotoUrl` is a presigned URL good for ~15 minutes. Don't persist it. It is `null` when the creator has no photo, or their photo has been hidden by a suspension.
- `busy` is `true` while the creator is on a call (or being rung) with someone else. Show it on the card ("In another call") and hold the call buttons — tapping would only get the `busy` error from `call:initiate`. It flips back the moment the call ends; both edges fire `creators:changed`, so a list that refetches on that event stays current.
- `online` comes from live socket presence and changes constantly. Re-fetch the first page when the screen regains focus rather than trusting a 10-minute-old list.

> **`sort=online` is a filter, not an ordering.** It means "online creators, most popular first". Presence lives in the API server's memory rather than the database, so it cannot be a stable pagination key — sorting by it would repeat and skip rows as people connect and disconnect mid-scroll. `?online=true` does the same thing on any sort.

### Cursor pagination — every list in this API works this way

There is no `page` or `offset` anywhere. Send `limit`, get back `nextCursor`; pass that cursor to get the next page; `nextCursor: null` means you are at the end.

```js
let cursor = null;
do {
  const qs = new URLSearchParams({ limit: "20", ...(cursor && { cursor }) });
  const page = await api(`/api/creators?${qs}`);
  render(page.creators);
  cursor = page.nextCursor;
} while (cursor && userKeptScrolling);
```

Cursors are opaque — do not parse, construct or store them beyond the current scroll session. A malformed one is a `400`.

The reason it is not offset: these lists are written to constantly. With offsets, one new creator appearing while the user scrolls shifts everything down a slot, and page 2 re-shows the last row of page 1 while silently skipping another.

### `GET /api/creators/{id}`

The profile screen, and **the request that tells you what every button on it should do.**

```json
{
  "id": "6a9b8c7d6e5f4a3b2c1d0e9f",
  "displayName": "Aria",
  "bio": "Voice artist, late nights",
  "age": 26,
  "online": true,
  "profilePhotoUrl": "https://...",
  "coverPhotoUrl": "https://...",
  "pricing": { "audioPerMinute": 10, "videoPerMinute": 20, "chatPerMinute": 5, "subscriptionWeekly": 100 },
  "availability": { "acceptingCalls": true, "acceptingChats": true },
  "stats": { "subscriberCount": 412, "contentCount": 37 },
  "subscription": { "id": "...", "status": "active", "expiresAt": "2026-09-12T18:30:00.000Z", "autoRenew": false },
  "access": {
    "audio":   { "allowed": true,  "reason": null, "requires": null, "rate": 10, "subscription": null },
    "video":   { "allowed": false, "reason": "subscription_required", "requires": "subscription", "rate": 20, "subscription": null },
    "chat":    { "allowed": false, "reason": "insufficient_balance", "requires": "credits", "rate": 5, "subscription": null },
    "content": { "allowed": true,  "reason": null, "requires": null, "rate": null, "subscription": null }
  },
  "content": [ /* up to 6 recent posts, each with its own entitlement */ ]
}
```

One request, four verdicts, and the first page of content. Render each action straight from its verdict:

```js
function callButton(verdict, kind) {
  if (verdict.allowed) return { label: `${kind} · ${verdict.rate}/min`, action: () => startCall(kind) };
  switch (verdict.reason) {
    case "subscription_required": return { label: "Subscribe to unlock", action: openSubscribeSheet };
    case "insufficient_balance":  return { label: `Top up · ${verdict.rate}/min`, action: openTopUp };
    case "creator_unavailable":   return { label: "Unavailable", disabled: true };
    case "blocked":               return null; // navigate away
  }
}
```

Only a derived `age` is ever exposed — the date of birth is never returned to anyone but the creator themselves.

Failures: `400` malformed id · `403` blocked · `404` no such creator, or suspended.

### `GET /api/creators/{id}/content`

That creator's published posts, cursor-paginated, each carrying your entitlement. Covered in `content-and-subscriptions.md`.

---

## [creator app] The creator's own console

Every route under `/api/provider` requires the `service_provider` role. A user hitting them gets `403`.

### `GET /api/provider/me`

The creator's full profile, including everything the public view hides: their date of birth, media a suspension has hidden, verification state, and the suspension reason if there is one.

```json
{
  "userId": "...", "name": "Aria", "displayName": "Aria", "bio": "...",
  "profilePhotoId": "...", "coverPhotoId": null,
  "gender": "female", "dateOfBirth": "2000-03-14T00:00:00.000Z", "age": 26,
  "languages": ["hindi"], "categories": ["music"],
  "pricing":      { "audioPerMinute": 10, "videoPerMinute": 20, "chatPerMinute": 5, "subscriptionWeekly": 100 },
  "access":       { "audio": "open", "video": "subscribers_only", "chat": "open" },
  "availability": { "acceptingCalls": true, "acceptingChats": true },
  "verification": { "state": "approved", "voiceSampleId": "...", "reviewedAt": "...", "rejectionReason": null },
  "stats":        { "subscriberCount": 412, "contentCount": 37, "totalEarnedCredits": 0 }
}
```

### The three `PATCH` endpoints

All partial — send only what changed; omitted fields are untouched. All return the full profile.

| Endpoint | Body | Notes |
|---|---|---|
| `PATCH /me` | `displayName` `bio` `gender` `dateOfBirth` `languages` `categories` `profilePhotoId` `coverPhotoId` | `bio` ≤ 500 chars. `dateOfBirth` must be 18+. Photo ids must be confirmed uploads the creator owns, and are public immediately |
| `PATCH /me/access` | `audio` `video` `chat`, each `open` or `subscribers_only` | |
| `PATCH /me/availability` | `acceptingCalls` `acceptingChats`, booleans | |

**Billing blocks.** Each timed price (`audioPerMinute`, `videoPerMinute`, `chatPerMinute`) buys one block of `billingBlockSeconds.<stream>` seconds — a minute unless an admin chose 10 seconds, an hour, etc. — and each block is charged as it starts. Cards, verdicts (`blockSeconds`) and socket events carry the block length; label prices "5 coins / 10 sec", never assume a minute. Likewise `subscriptionWeekly` is the price of one subscription period of `subscriptionPeriodDays` days (on cards; `periodDays` on each subscription) — a week by default, but it can be a day, a month or a year.

**Creators never see what users pay.** `GET /api/provider/me` has `earningRates` (their net per block / per subscriber week) instead of `pricing`; creator-side socket events carry `earnPerBlock` / `earnedSoFar` instead of rates and balances; call history gives the creator `creditsEarned`; their subscriber list gives `creatorCredits`; discovery omits prices for a creator viewer.

**Creators don't set prices.** Admins set them platform-wide (`/api/admin/pricing`) and can override any one creator (`PATCH /api/admin/creators/{id}/pricing`), along with the platform's commission on each stream. `pricing.*` on every profile is the effective price, and a `null` price means the feature isn't offered: render no button for it rather than "Free". `0` is a real, admin-chosen free price. The creator app doesn't show prices.

A price change **does not affect anything already running**: calls and chat sessions snapshot the rate and commission when they start, and subscriptions and content unlocks snapshot the price when bought.

Availability is separate from being online. A creator can be connected but not accepting calls; that produces `creator_unavailable`, not `offline`. Give it its own toggle, not a status derived from the socket.

### Voice sample — `POST /api/provider/me/verification`

**A creator is live from the moment they sign up.** There is no approval gate: `verification.state` defaults to `approved`, they appear in discovery immediately, and calls and chat work straight away.

This endpoint records a voice sample and **nothing else** — it deliberately does not change `verification.state`. Body: `{ "voiceSampleId": "<a confirmed voice_sample media id>" }`. A live creator who replaces their sample stays live, and a suspended one cannot lift the suspension by re-uploading.

The only transition that happens in practice is an **admin suspension**:

```
approved  ──admin suspends (with a reason)──▶  rejected
   ▲                                              │
   └──────────── admin restores ──────────────────┘
```

Build the creator's home screen around `verification.state`, but expect only two values:

| State | What to show |
|---|---|
| `approved` | The normal console. This is the default and the overwhelmingly common case |
| `rejected` | **Suspended.** Show `rejectionReason` prominently and say plainly that re-uploading will not lift it — only an admin can. Hidden from discovery, calls and chat all closed |
| `unverified` · `pending` | Reserved for a future review queue. Nothing sets them today; render them as "not live yet" if you see them |

A suspension also hides the creator's profile photo, cover photo and voice sample from everyone but themselves. The creator keeps seeing their own media, so badge it as hidden rather than letting it silently vanish from their own editor.

### `GET /api/provider/me/earnings`

```json
{
  "balance": 4820,
  "totals": { "calls": 3200, "chat": 890, "content": 450, "subscriptions": 1200, "total": 5740 },
  "transactions": [
    { "id": "...", "type": "call_credit", "amount": 10, "balanceAfter": 4820, "reference": "<callId>", "createdAt": "..." }
  ],
  "nextCursor": "..."
}
```

`totals` are gross credits earned per stream, all time. `balance` is the wallet now, which is lower if the creator has spent anything. The ledger is cursor-paginated and includes debits too — the totals count only the credit side.

There is no withdrawal. Credits accumulate; payouts are a later phase. Don't build a "withdraw" button that has nothing behind it.

### `GET /api/provider/me/subscribers`

Cursor-paginated. Includes subscribers who have **cancelled but whose paid period has not run out** — they still have access, and they are still subscribers until `expiresAt`.

```json
{
  "subscribers": [
    { "subscriptionId": "...", "user": { "id": "...", "name": "R" }, "status": "cancelled",
      "priceCredits": 100, "startedAt": "...", "expiresAt": "2026-09-12T18:30:00.000Z" }
  ],
  "nextCursor": null
}
```

---

## Blocking — `/api/blocks`

Available to both roles.

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/blocks` | `{ blockedId, reason? }`. Idempotent — `200` if already blocked, `201` if new |
| `GET` | `/api/blocks` | Who **you** have blocked. Cursor-paginated |
| `DELETE` | `/api/blocks/{id}` | Unblock. `204` |

A block is immediate and symmetric: neither side can call, chat, subscribe to, or discover the other, whoever did the blocking.

`GET /api/blocks` deliberately lists only blocks **you created**. There is no way to learn that someone has blocked you, and that is on purpose — surfacing it is a safety problem. Do not try to reconstruct it from a `blocked` verdict either.

After blocking, refresh discovery and the inbox: the creator disappears from lists immediately.

---

## Errors → user copy

| Status | Where | Suggested copy |
|---|---|---|
| `400` | Any write | Use the API's `error.message` — they are written to be shown. "Bio must be at most 500 characters" is already the right sentence |
| `401` | Anywhere | Silent re-auth, then retry. Never a visible error on the first occurrence |
| `402` | Subscribe, unlock | "Not enough credits." + top-up CTA. `402` is used **only** for money, so you can route on the status alone |
| `403` | Creator routes | Wrong role — an app bug, not a user problem. Log it |
| `403` | With `blocked` | Navigate back; do not explain |
| `404` | Creator profile | "This creator isn't available." — covers both "gone" and "suspended", which the app should not distinguish |
| `409` | Subscribe | Already subscribed — refresh and show the existing state rather than an error |

---

## Things not to do

- **Don't compute access in the app.** Ask for the verdict, switch on `reason`.
- **Don't offer top-up on a `blocked` or `creator_unavailable` verdict.** The order of the reasons exists so you don't have to think about this: just switch on what you were given.
- **Don't cache `profilePhotoUrl`.** It expires in minutes. Cache by `mediaId` if you must.
- **Don't build offset pagination.** There is none.
- **Don't show suspended creators.** They are already filtered out; don't reintroduce them from a stale cache.
- **Don't let a creator set a fractional price.** It is rejected, and the reason is not obvious from the error alone.
