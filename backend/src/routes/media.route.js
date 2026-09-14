import express from "express";
import { requireAuth } from "../middlewares/auth.js";
import {
  requestUploadUrl,
  confirmMediaUpload,
  getMediaViewUrl,
} from "../controllers/media.controller.js";

const router = express.Router();

/**
 * @swagger
 * /api/media/upload-url:
 *   post:
 *     summary: Get a presigned S3 PUT URL and a pending Media row
 *     description: >
 *       Media bytes never pass through this server. Call this endpoint, PUT the file
 *       straight to `uploadUrl` with the returned `Content-Type` header, then call
 *       `/api/media/{id}/confirm`. An upload that is never confirmed stays `pending`
 *       and is swept later. Chat attachments are created with an `expiresAt` ~24h ahead.
 *     tags: [Media]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [kind, mimeType, sizeBytes]
 *             properties:
 *               kind:
 *                 type: string
 *                 enum: [profile_photo, cover_photo, content, chat_attachment, voice_sample]
 *               mimeType:
 *                 type: string
 *                 description: Must be on the allowlist for the kind (images for photos, audio for voice samples).
 *                 example: image/jpeg
 *               sizeBytes: { type: integer, minimum: 1 }
 *               width: { type: integer }
 *               height: { type: integer }
 *               durationSec: { type: number }
 *     responses:
 *       201:
 *         description: Presigned upload URL plus the media id to confirm with.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mediaId: { type: string }
 *                 uploadUrl: { type: string }
 *                 s3Key: { type: string }
 *                 expiresIn: { type: integer, description: Seconds the upload URL stays valid. }
 *                 headers:
 *                   type: object
 *                   description: Headers the PUT must send verbatim, or the signature will not match.
 *       400:
 *         description: Unknown kind, disallowed mime type, or invalid sizeBytes.
 *       401:
 *         description: Missing or invalid token.
 *       413:
 *         description: Upload exceeds the size cap for this media type.
 *       503:
 *         description: Media storage is not configured on this server.
 */
router.post("/upload-url", requireAuth, requestUploadUrl);

/**
 * @swagger
 * /api/media/{id}/confirm:
 *   post:
 *     summary: Confirm that the presigned upload completed
 *     description: >
 *       Verifies the object exists in S3 and flips the row from `pending` to `uploaded`.
 *       Idempotent. A media id can only be attached to a profile, post, or chat message
 *       once it is confirmed.
 *     tags: [Media]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The confirmed media row.
 *       400:
 *         description: Malformed id, or the object never landed in S3 (row stays pending — retry the PUT).
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller does not own this media.
 *       404:
 *         description: No such media.
 */
router.post("/:id/confirm", requireAuth, confirmMediaUpload);

/**
 * @swagger
 * /api/media/{id}/view-url:
 *   get:
 *     summary: Get a short-lived presigned GET URL for a media object
 *     description: >
 *       Entitlement-checked. Owners and admins always pass; approved profile and cover
 *       photos are visible to any signed-in caller. Expired chat attachments return 404
 *       even while the S3 object still exists, so the app stops showing them on time.
 *     tags: [Media]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Presigned GET URL and its lifetime in seconds.
 *       401:
 *         description: Missing or invalid token.
 *       403:
 *         description: Caller is not entitled to view this media.
 *       404:
 *         description: No such media, upload unconfirmed, or the media has expired.
 */
router.get("/:id/view-url", requireAuth, getMediaViewUrl);

export default router;
