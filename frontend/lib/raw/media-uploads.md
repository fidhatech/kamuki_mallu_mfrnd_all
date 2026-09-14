# Media Uploads — Implementation Guide

Covers `/api/media/*`: how a photo, video or voice sample gets from the device into the product, and how it comes back out.

Every image, video and audio file in Fidha goes through this one pipeline — profile photos, cover photos, content posts, chat attachments and verification voice samples. There is one model behind it (`Media`) and one set of three endpoints. If you build this once, correctly, every other feature is a matter of passing a `mediaId` around.

## The one rule that shapes everything

**Bytes never pass through the backend.** The device uploads straight to S3 and downloads straight from S3, using short-lived presigned URLs the backend mints. Node only ever sees the metadata.

This is not an optimisation detail you can ignore. There is no multipart endpoint to POST a file to, and there never will be — a 100 MB video going through the API server would occupy a request worker for the whole upload.

## The upload flow

```
1. POST /api/media/upload-url   { kind, mimeType, sizeBytes }
                                → { mediaId, uploadUrl, headers, expiresIn }

2. PUT  <uploadUrl>             the raw bytes, with the returned headers
                                → 200 from S3 (not from us)

3. POST /api/media/{mediaId}/confirm
                                → { status: "uploaded" }

4. use mediaId wherever it belongs (profile, post, chat message)
```

Four steps, and **step 3 is not optional**. A media row that is never confirmed stays `pending` forever and every endpoint that accepts a `mediaId` will reject it with `400 media upload is not confirmed`.

### 1. `POST /api/media/upload-url`

Auth: any signed-in account.

| Field | Type | Required | Notes |
|---|---|---|---|
| `kind` | string | yes | `profile_photo` · `cover_photo` · `content` · `chat_attachment` · `voice_sample` |
| `mimeType` | string | yes | Must be on the allowlist for that kind — see the table below |
| `sizeBytes` | integer | yes | The real byte length. Validated against a per-media-type cap |
| `width` / `height` | integer | no | Lets the app lay out a placeholder before the bytes arrive |
| `durationSec` | number | no | For video and audio |

`201 Created`:

```json
{
  "mediaId": "6a9c1f2e8d3b4a5c6d7e8f90",
  "uploadUrl": "https://fidha-media.s3.ap-south-1.amazonaws.com/content/6a9b.../1757068800000-3f2a....jpg?X-Amz-Signature=...",
  "s3Key": "content/6a9b8c7d6e5f4a3b2c1d0e9f/1757068800000-3f2a1b4c.jpg",
  "expiresIn": 900,
  "headers": { "Content-Type": "image/jpeg" }
}
```

**Send `headers` verbatim on the PUT.** The `Content-Type` is part of what was signed; a PUT with a different one — or with none — fails the signature check and S3 returns `403 SignatureDoesNotMatch`. This is the single most common way this integration breaks.

### 2. The PUT

```js
await fetch(uploadUrl, {
  method: "PUT",
  headers,             // exactly what the API returned
  body: fileBlob,      // raw bytes — NOT FormData, NOT multipart
});
```

Do not wrap the file in `FormData`. A presigned PUT expects the object body to be the file itself; a multipart envelope gets stored as the object, and the image is then permanently corrupt in a way that only shows up when someone tries to view it.

`uploadUrl` is valid for `expiresIn` seconds (900 by default). On a slow connection a large video can outlive that — see **Retrying** below.

### 3. `POST /api/media/{id}/confirm`

Auth: the owner.

No body. The backend does a `HEAD` against S3 to check the object actually landed, then flips the row from `pending` to `uploaded`.

`200 OK`:

```json
{
  "mediaId": "6a9c1f2e8d3b4a5c6d7e8f90",
  "kind": "content",
  "status": "uploaded",
  "moderationState": "pending",
  "expiresAt": null
}
```

Idempotent — confirming twice is fine and does not re-check S3.

Failures: `400` the object is not in S3 (the PUT did not complete — the row stays `pending` so you can retry the same URL) · `403` not your media · `404` no such media.

## Kinds, types and limits

| `kind` | Allowed MIME types | Cap | Key prefix | Moderated? | Expires? |
|---|---|---|---|---|---|
| `profile_photo` | `image/jpeg` `image/png` `image/webp` `image/heic` | 10 MB | `profile/` | yes | no |
| `cover_photo` | same as above | 10 MB | `cover/` | yes | no |
| `content` | those, plus `video/mp4` `video/quicktime` `video/webm` | 10 MB image / 100 MB video | `content/` | yes | no |
| `chat_attachment` | same as `content` | 10 MB image / 100 MB video | `chat/` | **no** | **~24h** |
| `voice_sample` | `audio/mpeg` `audio/mp4` `audio/aac` `audio/webm` `audio/ogg` `audio/wav` | 10 MB | `voice/` | yes | no |

Caps are per *media type*, not per kind: an image is measured against the image cap, a video against the video cap, whatever the kind. They are configurable server-side (`MAX_UPLOAD_BYTES_IMAGE`, `MAX_UPLOAD_BYTES_VIDEO`, `MAX_UPLOAD_BYTES_AUDIO`), so **do not hardcode these numbers in the app** — an oversized file comes back as a clean `413`, which is a better source of truth than a constant that drifts.

Validation happens before any URL is minted. A rejected request creates no media row and issues no signature, so there is nothing to clean up.

## Viewing media

### `GET /api/media/{id}/view-url`

Returns a short-lived presigned GET.

```json
{
  "url": "https://fidha-media.s3.ap-south-1.amazonaws.com/content/...?X-Amz-Signature=...",
  "expiresIn": 900,
  "mediaId": "6a9c1f2e8d3b4a5c6d7e8f90",
  "kind": "content",
  "mimeType": "image/jpeg",
  "width": 1080,
  "height": 1350,
  "durationSec": null,
  "expiresAt": null
}
```

Who can see what:

| Kind | Who gets a URL |
|---|---|
| Any kind | The owner, and admins |
| `profile_photo` / `cover_photo` | Anyone signed in — **but only once a moderator has approved it** |
| `content` | Only through the content endpoints, and only if entitled (see `content-and-subscriptions.md`) |
| `chat_attachment` | Only through the chat endpoints, and only thread participants |
| `voice_sample` | Owner and admins only |

**In practice you will rarely call this endpoint directly.** Content and chat responses already embed resolved URLs for the media you are entitled to see, so a feed of 20 posts is one request, not 21. Call it directly for a creator's own uploads, an admin reviewing a voice sample, or to refresh a URL that has aged out mid-session.

Failures: `403` not entitled · `404` no such media, upload unconfirmed, **or the media has expired**.

## The 24-hour rule for chat attachments

Anything uploaded as `chat_attachment` gets an `expiresAt` 24 hours out, and after that the API refuses to serve a view URL for it — `404`, exactly on time, regardless of what S3 is doing.

What the app should do about it:

- **Treat `mediaExpired: true` on a chat message as a normal render state**, not an error. Show a "photo expired" placeholder in the bubble. The message itself stays in the transcript forever; only the bytes go.
- **A cached URL outlives the entitlement.** A presigned GET is valid for its 15 minutes even after the media expires. If you cache decoded images, key the cache on `mediaId` and evict on `expiresAt`, or a user will keep seeing an image the product has promised to delete.
- The actual S3 object is deleted by a daily lifecycle rule, so it may physically survive up to ~48h even though nothing can reach it after 24. If the product ever puts "disappears in 24 hours" in user-facing copy, tell us — that promise needs a stricter mechanism than the one we have. See `infra/s3/README.md`.

## Moderation

Everything except `chat_attachment` is created with `moderationState: "pending"`.

Approval is not something the uploader triggers. It happens when an admin approves the thing the media belongs to:

- Approving a **creator** clears their profile photo, cover photo and voice sample.
- Approving a **content post** clears that post's media and its preview.

So a creator can attach a photo to their profile immediately — `PATCH /api/provider/me` accepts any confirmed photo they own — but **nobody else sees it until the creator is approved**. The creator's own `GET /api/provider/me` always shows it. Build the profile editor around that: the creator sees their new photo instantly, with a "pending review" badge, and other users see the old one (or none) until review passes.

## Upload progress and retry

The part most likely to be got wrong in a mobile client.

### Progress

`fetch` gives you no upload progress. Use `XMLHttpRequest` on web, or the platform uploader (`URLSession` background tasks on iOS, WorkManager + OkHttp on Android) natively:

```js
const upload = (url, headers, blob, onProgress) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`S3 ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(blob);
  });
```

Show progress against the **upload**, and treat `confirm` as the last 5% — a progress bar that hits 100% and then sits there while confirm runs reads as a hang.

### Retrying

Failures split into two kinds, and they want different handling:

| What happened | How you know | What to do |
|---|---|---|
| Transient network failure | The PUT errored, or the connection dropped | **Retry the same `uploadUrl`.** It stays valid for its full 15 minutes and S3 overwrites cleanly. Do not request a new one — you would orphan the first media row |
| The URL expired mid-upload | S3 returns `403` with `Request has expired` | Request a **new** `upload-url` and start over. The old `pending` row is swept server-side |
| The file is too big | The API returned `413` at step 1 | Not retryable. Compress, downscale, or refuse — and use the message from the API rather than a hardcoded limit |
| Wrong type | `400` at step 1 | Not retryable. This is a bug in the app's picker filter |

A pragmatic policy that covers real-world mobile: **three attempts on the same URL** with backoff (1s, 4s), then one fresh presign and one more attempt, then surface a failure with a retry button. Never retry silently forever — a user on a train will burn their data allowance on a video that is never going to land.

### Resuming across app death

Persist the in-flight upload as `{ mediaId, uploadUrl, expiresAt, localFileUri, kind }` before starting the PUT. On relaunch:

- URL still valid → resume by re-PUTting.
- URL expired → presign again for the same file.
- Bytes already landed but confirm never ran → just call confirm. It succeeds, because the object is there.

That last case is the one that bites: the upload completed, the app was killed during confirm, and without persistence the user's photo exists in S3 but is invisible forever.

## Errors → user copy

| Status | Meaning | Suggested copy |
|---|---|---|
| `400` (unknown kind / bad mime) | The app sent something the API does not accept | "That file type isn't supported." — and fix the picker filter |
| `400` (`upload has not been completed`) | Confirm ran before the object landed | Silently retry the PUT; only surface after retries fail |
| `401` | Token missing or expired | Re-auth, then resume the upload |
| `403` | Not your media, or not entitled to view | "You don't have access to this." |
| `404` (on view-url) | Deleted, unconfirmed, or expired | For chat: "This photo has expired." Elsewhere: "This isn't available any more." |
| `413` | Over the size cap | "That file is too large. Try a smaller one." Use the API's message for the actual limit |
| `503` | S3 is not configured on that server | "Uploads are unavailable right now." — this is an ops problem, not a user problem |
| S3 `403` on PUT | Signature mismatch or expired URL | Never show to the user. Re-presign and retry once |

## Things not to do

- **Don't POST files to the API.** There is no such endpoint.
- **Don't drop the returned `headers`.** Missing `Content-Type` is the number one cause of `SignatureDoesNotMatch`.
- **Don't use `FormData`.** The body is the file.
- **Don't skip confirm.** An unconfirmed media id is rejected everywhere it is used.
- **Don't cache presigned URLs across sessions.** They are minutes-long by design. Cache the `mediaId`, resolve the URL when you need it.
- **Don't hardcode size or type limits.** They are server-side config; let the `413`/`400` tell you.
- **Don't assume an uploaded photo is publicly visible.** It is not, until moderation clears it.
