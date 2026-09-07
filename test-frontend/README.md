# Fidha Switchboard — API test console

An operator console for exercising the whole backend end to end: OTP auth, wallet and
top-up, media uploads, creator profiles, discovery, content and paid unlocks, subscriptions,
1:1 chat with per-minute billing, blocking, live WebRTC calls, and admin takedowns.

This is **not** the real client. It is a console: every panel is a thin, honest wrapper over
one part of the API, and where the API forces a decision the panel says so out loud.

## Run it

The backend runs on port **3000**, so this app runs on **3001**.

```bash
npm install
npm run dev        # http://localhost:3001
```

Point it at your backend two ways (runtime override wins):

- **Env** — set `NEXT_PUBLIC_API_BASE_URL` (copy `.env.example` → `.env.local`).
- **Runtime** — the **endpoint** field in the top bar; saved to `localStorage`.

Default is `http://localhost:3000`. The status dots go green when the backend is reachable.

## One tab = one login

Each browser tab holds its own token in `sessionStorage`, so **three tabs are three parties**.
A full run needs all three:

| Tab | Sign in as | Why you need it |
|---|---|---|
| A | `service_provider` | Publishes content, takes calls and chats. Must stay open to show **online** |
| B | `user` | Spends credits |
| C | `admin` | Optional — for taking a creator or a post *down*. Nothing needs approving |

Tab C is no longer a required step. **Moderation is reactive**: a creator is live from
signup and a post publishes the moment it is created. The admin tab exists to take something
down afterwards and to put it back. If discovery looks empty, the likely causes are a
blocked pair, a suspended creator, or the creator simply not existing yet.

## The end-to-end run

1. **Sign-in screen → Seed test lines.** Create a `user` (with a balance) and a
   `service_provider` (with rates).
2. **Tab A — creator.** *Profile* tab: set the four prices, per-feature access, availability.
   Upload a photo and a voice sample. All of it is live at once — the photo is public
   immediately and the sample is just recorded.
3. **Tab A → Content.** Publish a post. Try all three visibilities and both unlock modes.
   Each one is live the moment you hit Publish.
4. **Tab B — user.** *Discover* → open the creator. Every button is drawn from the access
   verdict the API returned: "Call · 10/min", "Subscribe to unlock", "Top up · 6/min".
5. **Subscribe**, then watch the video verdict flip from `subscription_required` to allowed
   without a page reload.
6. **Unlock a paid post.** Watch the wallet drop and the media appear. Hit unlock again —
   it returns 200 and charges nothing.
7. **Chat.** Start a session from the creator sheet. The meter ticks once a minute; both
   tabs see it. Send a photo. End the session and read the system message in the transcript.
8. **Call.** From *Discover* or the *Lines* tab. Accept in Tab A and watch the billing meter.
9. **Tab C — Admin** (optional). Sign in with the *Admin* toggle, using
   `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` from the backend's `.env`. Suspend
   the creator and watch them vanish from Tab B's discovery and their photo stop loading;
   take the post down and watch it 404. Restore both.

## What to poke at deliberately

The console is built to make the awkward parts visible:

- **Drain a wallet mid-chat.** The server force-ends the session with
  `insufficient_balance` and no partial minute is ever charged.
- **Replay a top-up webhook.** *Wallet → recent orders → replay webhook.* It must credit
  nothing the second time. (There is no real gateway — the console plays the payment
  provider itself, which is what the unauthenticated-by-design webhook allows.)
- **Block someone.** They disappear from discovery immediately, in both directions, and the
  next chat message gets `blocked` rather than a top-up prompt.
- **Cancel a subscription.** Nothing is refunded and nothing is lost — the row stays
  `active: true` until it expires. The panel renders `active`, never `status`.
- **Turn off "accepting calls"** while staying online. The verdict becomes
  `creator_unavailable`, which is a different thing from offline.
- **Suspend a creator from Tab C** while Tab B has their profile open. The next action gets
  `creator_unavailable` or a 404 — a suspension closes discovery, calls and chat together,
  because they all read the same field.
- **Kill a tab mid-chat.** The session ends server-side rather than billing a phone that
  lost signal.

## Environment gotchas

- **Per-minute billing needs a replica-set Mongo** (transactions). On a standalone `mongod`,
  calls and chats connect but never bill.
- **Media needs S3.** Without `AWS_S3_BUCKET` / `AWS_S3_REGION` on the backend, every upload
  returns `503`, so no photos, content posts or chat attachments. Everything else still
  works — a creator is live without a photo. See
  `infra/s3/README.md` for the bucket, CORS and lifecycle setup. **CORS matters**: the
  browser PUTs straight to S3, and without a CORS rule that allows `PUT` from
  `http://localhost:3001` the upload fails with an opaque network error.
- **Real OTP needs msg91 credentials.** Without them, configure a bypass number instead.
- **Chat attachments expire after 24h.** An expired one stays in the transcript with a
  "photo expired" placeholder — that is correct, not a bug.

## Not built — don't expect it here

- **Pre-publication moderation.** Creators are live from signup and posts publish on
  creation. Admin takedown is the only lever, and it is after the fact.
- **Push notifications.** A backgrounded socket is a dead socket: a message or call to a tab
  that is not focused arrives only when it reconnects.
- **A real payment gateway.** The `dev` provider moves no money and refuses to run when the
  backend has `NODE_ENV=production`.
- **Creator payouts.** Earnings accumulate; there is no withdrawal.

## Layout

```
lib/
  api.ts             every endpoint, one typed method each
  types.ts           response shapes
  upload.ts          presign → PUT (XHR, real progress) → confirm
  useSwitchboard.ts  the single socket: calls AND chat, plus the event log
components/
  Workspace.tsx      role-aware tab router; a live call takes over the whole workspace
  panels/            one panel per feature area
```

Two things the panels are deliberate about, because they are the two ways this API is most
often misread:

- **Branch on `entitled`, never on `visibility`.** A non-entitled viewer's `media` array is
  empty — there is no URL to leak.
- **Render a subscription's `active`, never its `status`.** A cancelled subscription still
  grants access until it expires, and an `active` one may already have lapsed.

Everything the console does maps to a guide in `implementation-guide/`. If the two disagree,
`/api-docs` wins.
