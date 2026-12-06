# Content & Subscriptions — Implementation Guide

Covers `/api/content/*` and `/api/subscriptions/*`: publishing posts, the three visibility modes, paid unlocks, weekly subscriptions, and the home feed.

Sections are marked **[creator app]** and **[user app]**.

---

## The model

A creator publishes **posts**. Each post is one of three things, and the creator decides per post:

| `visibility` | Who sees the media |
|---|---|
| `public` | Anyone |
| `subscribers` | Anyone with an active subscription to that creator |
| `paid` | Anyone who has bought an unlock for that specific post |

A **subscription** is weekly, per creator, paid from the wallet. It unlocks all `subscribers` content, and it is also what `subscribers_only` calls and chat check against (see `creator-profiles.md`).

A **paid unlock** is per post. The creator chooses, per post, whether it is `permanent` or `timed` — a timed unlock expires after `unlockDurationHours` and can be bought again.

These are independent. A subscription does **not** unlock `paid` posts; that is deliberate, and it is how a creator sells something extra to people who already subscribe.

---

## The single most important rule

**A viewer who is not entitled never receives a media URL.** Not a broken one, not an expiring one, not one behind a flag. The `media` array comes back empty.

What they get instead is enough to render the lock properly:

```json
{
  "id": "6a9c...",
  "creatorId": "6a9b...",
  "caption": "Behind the scenes",
  "visibility": "paid",
  "priceCredits": 50,
  "unlockMode": "timed",
  "unlockDurationHours": 48,
  "mediaCount": 3,
  "entitled": false,
  "reason": "unlock_required",
  "media": [],
  "preview": { "url": "https://...s3...", "mimeType": "image/jpeg", "width": 1080, "height": 1350 },
  "stats": { "viewCount": 812, "unlockCount": 44, "earnedCredits": 2200 },
  "publishedAt": "2026-09-04T11:02:00.000Z",
  "createdAt": "2026-09-04T10:58:00.000Z"
}
```

| Field | Use it for |
|---|---|
| `entitled` | The only thing to branch on. Never infer from `visibility` |
| `reason` | `subscription_required` or `unlock_required` — decides which CTA |
| `preview` | The creator's teaser image. Render this behind the lock |
| `mediaCount` | "3 photos" on the lock overlay, without leaking the media |
| `priceCredits` | The unlock price, for a `paid` post |

**Every list endpoint carries these per item**, so a feed of locked and unlocked posts renders in one request. There is no per-item entitlement call to make.

If `preview` is `null` the creator didn't supply one — fall back to a blurred placeholder of your own, not an empty box.

---

## [creator app] Publishing

### `POST /api/content`

| Field | Type | Required | Notes |
|---|---|---|---|
| `mediaIds` | string[] | yes | 1–10 confirmed `content` uploads the creator owns. See `media-uploads.md` |
| `caption` | string | no | ≤ 2000 chars |
| `previewMediaId` | string | no | The teaser shown to non-entitled viewers. Strongly recommended for anything gated |
| `visibility` | string | no | `public` (default) · `subscribers` · `paid` |
| `priceCredits` | integer | when `paid` | Whole credits, > 0 |
| `unlockMode` | string | no | `permanent` (default) · `timed` |
| `unlockDurationHours` | integer | when `timed` | Whole hours ≥ 1 |

The post is **live immediately** — `moderationState: "approved"` with `publishedAt` set. There is no review step to wait through.

Moderation is reactive: an admin can take a post down afterwards, which sets `moderationState: "rejected"`, clears `publishedAt`, and makes the post 404 for users while its media stops resolving. The creator always sees their own work in full, taken down or not — so badge it rather than letting it silently vanish from their own editor.

Failures: `400` validation, or a media id that isn't a confirmed upload · `403` not a creator, or media owned by someone else.

### `PATCH /api/content/{id}` · `DELETE /api/content/{id}`

Edit `caption`, `visibility`, `priceCredits`, `unlockMode`, `unlockDurationHours`. Delete is a soft delete returning `204`; the post stops being served immediately, and existing unlock records stay auditable.

**A price change never reprices a sale.** Unlocks snapshot what was paid. If a creator raises the price from 50 to 200, everyone who already bought at 50 keeps their access, unchanged. Worth saying in the editor.

Making a post `paid` requires a price in the same request — `PATCH { visibility: "paid" }` alone is a `400`.

`404` for another creator's post, not `403` — its existence isn't their business.

---

## [user app] Reading content

### `GET /api/content/{id}`

One post, as you're allowed to see it. Increments the view count (once per request, and not for the creator's own views).

`403` blocked · `404` no such post — missing, deleted, taken down, or its creator is suspended.

### `GET /api/content/feed`

The home feed: published posts from creators the user **subscribes to**, newest first, cursor-paginated.

```json
{ "content": [ /* items as above, each with its own entitled/reason */ ], "nextCursor": "eyJ2Ijoi..." }
```

Empty for a user with no subscriptions. That is the common case for a new user, and the empty state matters — send them to discovery (`GET /api/creators`), don't show a blank screen.

Note that a `paid` post from a creator you subscribe to still appears **locked** in this feed. That is correct and it is the point of `paid`.

A post an admin has taken down disappears from the feed entirely, as does a suspended creator's whole catalogue.

### `GET /api/creators/{id}/content`

The same shape, for one creator's profile screen. Cursor-paginated, published posts only.

---

## [user app] Unlocking a paid post

### `POST /api/content/{id}/unlock`

No body. Debits the user, credits the creator, and returns the post **in full** — you do not need a second request to render it.

| Status | Meaning |
|---|---|
| `201` | Bought just now |
| `200` | Already unlocked; nothing was charged |
| `402` | Not enough credits — route to top-up. Nothing was granted |
| `403` | Blocked |
| `404` | No such post, or it isn't published |
| `409` | This post isn't sold individually (it's `public` or `subscribers`) |

**It is idempotent**, so a retry after a dropped response is safe: you get `200` and the post, not a second charge. Retry freely on network failure — this is exactly the endpoint where a user double-taps.

The `200` vs `201` split is there so you can tell "you just paid" from "you already owned this" and show a receipt only for the former.

### Timed unlocks

For a `timed` post the unlock expires after `unlockDurationHours`. After that the post reverts to `entitled: false` and can be bought again — the second purchase **updates the same record** rather than adding a duplicate receipt.

For a user this is not obviously distinguishable from a subscription lapse, so be explicit in the UI: show the remaining time on a timed unlock ("Unlocked · 41h left"), and label the price as "48-hour access" rather than a plain price. A user who pays twice for the same photo without understanding why will treat it as being charged twice for the same thing.

---

## Subscriptions

Users only — a creator hitting these gets `403`.

### `POST /api/subscriptions`

`{ "creatorId": "..." }` → `201`:

```json
{
  "id": "6a9d...",
  "creatorId": "6a9b...",
  "creator": { "id": "...", "name": "Aria", "displayName": "Aria", "profilePhotoId": "..." },
  "status": "active",
  "active": true,
  "priceCredits": 100,
  "startedAt": "2026-09-05T18:30:00.000Z",
  "expiresAt": "2026-09-12T18:30:00.000Z",
  "autoRenew": false,
  "cancelledAt": null
}
```

**Render `active`, not `status`.** They answer different questions, and `status` is the wrong one in both directions:

- `status: "cancelled"` with `active: true` — cancelled, but the paid week hasn't run out. They still have full access.
- `status: "active"` with `active: false` — the row hasn't been relabelled by the nightly tidy-up yet, but it has expired. No access.

`active` is computed from the dates at read time and is always right. Anything you show a user — the badge, the button, whether to draw a lock — comes from `active`.

Failures: `400` missing/malformed `creatorId` · `402` not enough credits (nothing created) · `403` blocked · `404` creator not found or not approved · `409` you already have an active subscription.

Treat `409` as a state-sync problem, not an error: refetch and show the subscription they already have.

A creator whose `subscriptionWeekly` is `0` can be subscribed to for free — no wallet movement at all. Show "Free" rather than "0 credits".

### `GET /api/subscriptions`

Cursor-paginated, newest first. `?status=active` restricts to subscriptions that currently grant access.

### `POST /api/subscriptions/{id}/cancel`

Idempotent, `200`. Sets `status: "cancelled"` and `autoRenew: false`. **There is no refund and no immediate loss of access** — `active` stays `true` until `expiresAt`.

The confirmation dialog should say so: "You'll keep access until 12 September." Users cancel expecting either a refund or an instant cut-off; neither happens.

`409` if it has already ended.

### `POST /api/subscriptions/{id}/renew`

Charges **today's price**, not the original snapshot — a renewal is a fresh purchase. Renewing early extends from the current `expiresAt`, so nothing paid for is lost; renewing a lapsed subscription restarts from now.

`402` if the wallet is short, and nothing changes.

`autoRenew` exists on the model and is always `false` today. Nothing renews on its own; the app must offer the button. Don't build UI implying automatic renewal.

---

## Wallet & top-up

### `GET /api/wallet`

`{ balance, transactions: [...] }` — the 20 most recent ledger rows. Transaction types the app may see: `seed`, `topup`, `call_debit`/`call_credit`, `chat_debit`/`chat_credit`, `content_debit`/`content_credit`, `subscription_debit`/`subscription_credit`.

### `GET /api/wallet/topup/packages`

```json
{ "provider": "dev",
  "packages": [ { "id": "starter", "credits": 100, "amountMinor": 9900, "currency": "INR" } ] }
```

`amountMinor` is the smallest currency unit — 9900 is ₹99.00. Divide by 100 for display; never store money as a float.

### `POST /api/wallet/topup/order`

`{ "packageId": "starter" }` → `201` with the order and a `providerOrderId` for the payment SDK.

> **Nothing is credited here.** Credits arrive only when the payment provider calls our webhook. After the payment SDK reports success, **poll `GET /api/wallet`** until the balance moves — the webhook may land a moment before or after the SDK's callback. A few polls over ~10 seconds, then a "this is taking a while" state; do not block the user's screen indefinitely.

**There is no real payment gateway yet.** `provider: "dev"` moves no money and is disabled entirely when the backend runs in production. Build the screens against this shape — when a real gateway lands, only the SDK call in the middle changes — but do not ship a top-up flow to real users against the dev provider.

`GET /api/wallet/topup/orders` gives the order history, cursor-paginated.

---

## Errors → user copy

| Status | Where | Suggested copy |
|---|---|---|
| `400` | Any write | Use `error.message`; they are written to be shown |
| `402` | Unlock, subscribe, renew | "Not enough credits" + top-up CTA. Only money uses `402` |
| `403` | Any | Blocked — navigate back without explaining |
| `404` | Post or creator | "This isn't available any more." Covers deleted, taken down, and suspended — the app should not distinguish them |
| `409` | Unlock | The post isn't for sale — a stale screen. Refetch |
| `409` | Subscribe | Already subscribed. Refetch and show it |
| `413` | Upload | Too large — see `media-uploads.md` |

---

## Things not to do

- **Don't branch on `visibility` to decide whether to show media.** Branch on `entitled`.
- **Don't render `status` on a subscription.** Render `active`.
- **Don't assume a subscription unlocks `paid` posts.** It doesn't, by design.
- **Don't fear retrying an unlock.** It is idempotent; a retry returns `200` and charges nothing.
- **Don't show "0 credits".** Show "Free".
- **Don't imply auto-renewal.** Nothing renews itself yet.
- **Don't trust a locally cached `entitled: true`.** A timed unlock or a subscription can lapse between screens. Refetch when a screen regains focus.
