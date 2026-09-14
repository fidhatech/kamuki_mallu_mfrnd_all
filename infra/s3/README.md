# S3 media bucket

One bucket holds every uploaded object. The key prefix is what distinguishes them, and it is
load-bearing: `chat/` is the prefix the expiry rule below targets, so chat attachments must
be written there and nothing else may be.

| Prefix | What lives there | Lifetime |
|---|---|---|
| `profile/` | creator profile photos | until replaced |
| `cover/` | creator cover photos | until replaced |
| `content/` | content post media | until the post is deleted |
| `voice/` | verification voice samples | until re-verification |
| `chat/` | chat attachments | **~24 hours** |

## Applying the lifecycle rule

```sh
aws s3api put-bucket-lifecycle-configuration \
  --bucket "$AWS_S3_BUCKET" \
  --lifecycle-configuration file://infra/s3/lifecycle.json
```

Verify it took:

```sh
aws s3api get-bucket-lifecycle-configuration --bucket "$AWS_S3_BUCKET"
```

## How the 24 hours actually works

Three layers, and only the first is exact:

1. **The API refuses to serve a view URL** for a `Media` row past its `expiresAt`
   (`CHAT_MEDIA_TTL_HOURS`, default 24). This is exact to the second, and it is what the app
   experiences — an expired attachment disappears from the conversation on time whatever S3
   is doing.
2. **A Mongo TTL index** on `Media.expiresAt` removes the row. Mongo's TTL monitor runs about
   once a minute, so this lags by up to a minute or so.
3. **This lifecycle rule** deletes the object itself. S3 evaluates lifecycle rules once a day
   and `Days: 1` means "at least one day", so an object may survive up to roughly 48 hours.

So deletion is best-effort ~24h: the app stops serving at exactly 24h, the bytes go later.

**If "disappears in 24 hours" ever becomes a promise made to users in the app copy, this gap
is not good enough** — that needs a scheduled worker issuing `DeleteObject` against expired
rows, which is a small addition to `storageService` and a cron. Worth revisiting before any
such copy ships.

## Bucket settings this assumes

- **Block all public access: ON.** Every read is a presigned GET; nothing is public.
- **CORS** must allow the app's origins to `PUT` (upload) and `GET` (view), or direct-to-S3
  uploads fail in a browser with an opaque network error:

```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedOrigins": ["https://your-app-origin"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

```sh
aws s3api put-bucket-cors --bucket "$AWS_S3_BUCKET" --cors-configuration file://infra/s3/cors.json
```

- The IAM principal the backend signs with needs `s3:PutObject`, `s3:GetObject`,
  `s3:HeadObject` and `s3:DeleteObject` on `arn:aws:s3:::$AWS_S3_BUCKET/*`. It does not need
  `s3:ListBucket`.
