# Fidha Switchboard — API test console

An operator console for exercising the Fidha backend end to end: auth, wallet,
provider directory, live WebRTC audio/video calls, and per-minute billing.

## Run it

The backend runs on port **3000**, so this app runs on **3001**.

```bash
npm install
npm run dev        # http://localhost:3001
```

Point it at your backend two ways (runtime override wins):

- **Env** — set `NEXT_PUBLIC_API_BASE_URL` (copy `.env.example` → `.env.local`).
  This becomes the default endpoint, baked in at build time.
- **Runtime** — the **endpoint** field in the top bar; saved to `localStorage`
  and overrides the env default per-browser.

Default is `http://localhost:3000`. The API/socket status dots go green when the
backend is reachable.

## Place a real billed call (two tabs)

Each browser tab holds one login (token in `sessionStorage`), so two tabs are
two parties.

1. On the sign-in screen, **Seed test lines**: create a `user` (with an initial
   balance) and a `service_provider` (with a rate/min).
2. **Tab A** — sign in as the provider. Leave it open so they show `online` in
   the directory (presence = live socket).
3. **Tab B** — sign in as the user, pick the provider from the directory, and
   place an **audio** or **video** call.
4. Accept in Tab A. The **billing meter** ticks once per minute — the caller's
   balance drains, the provider's earnings rise, and every socket event streams
   in the right rail.

> Per-minute billing needs the backend pointed at a **replica-set** Mongo
> (transactions). Without it, calls connect but never bill. Set `TURN_SECRET` /
> `TURN_HOST` on the backend for calls to traverse NATs.

## What it exercises

`POST /api/auth/register` · `POST /api/auth/login` · `PATCH /api/provider/rate` ·
`GET /api/providers` · `GET /api/turn-credentials` · `POST /api/seed/user` ·
`POST /api/seed/topup` · the full `call:*` socket lifecycle and
`call:billing-tick`.
