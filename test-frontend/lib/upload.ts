"use client";

import { api } from "./api";
import type { MediaKind } from "./types";

// The whole upload contract in one function, so every panel that needs media does it the
// same way: presign → PUT the raw bytes straight to S3 → confirm.
//
// Bytes never touch the backend. The PUT goes to AWS directly, which is why this uses
// XMLHttpRequest rather than fetch — fetch reports no upload progress, and on a 100MB video
// a progress bar is the difference between "working" and "frozen".

export type UploadPhase = "presigning" | "uploading" | "confirming" | "done" | "failed";

export interface UploadProgress {
  phase: UploadPhase;
  /** 0–1 across the whole operation, not just the PUT. */
  ratio: number;
  error?: string;
}

const putWithProgress = (
  url: string,
  headers: Record<string, string>,
  file: File,
  onRatio: (r: number) => void,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    // Send the returned headers verbatim. The Content-Type is part of what was signed;
    // changing or omitting it produces SignatureDoesNotMatch, which is the single most
    // common way this integration breaks.
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onRatio(e.loaded / e.total);
    };
    xhr.onload = () =>
      xhr.status < 300
        ? resolve()
        : reject(new Error(`S3 rejected the upload (${xhr.status})`));
    xhr.onerror = () => reject(new Error("network error during upload"));
    xhr.ontimeout = () => reject(new Error("upload timed out"));
    // The file itself is the body — NOT FormData. A multipart envelope would be stored
    // as the object and the image would be silently corrupt.
    xhr.send(file);
  });

/**
 * Upload one file and return its confirmed mediaId.
 *
 * Retries the PUT on the *same* presigned URL, which stays valid for its full window —
 * requesting a new one would orphan the first media row.
 */
export async function uploadMedia(
  file: File,
  kind: MediaKind,
  onProgress?: (p: UploadProgress) => void,
  attempts = 3,
): Promise<{ mediaId: string } | { error: string }> {
  const report = (phase: UploadPhase, ratio: number, error?: string) =>
    onProgress?.({ phase, ratio, error });

  report("presigning", 0.02);

  const ticket = await api.uploadUrl({
    kind,
    mimeType: file.type,
    sizeBytes: file.size,
  });

  if (!ticket.ok || !ticket.data) {
    const error = ticket.error ?? "could not get an upload URL";
    report("failed", 0, error);
    return { error };
  }

  const { mediaId, uploadUrl, headers } = ticket.data;

  let lastError = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      report("uploading", 0.05);
      await putWithProgress(uploadUrl, headers, file, (r) =>
        // The PUT is 90% of the work; presign and confirm bookend it.
        report("uploading", 0.05 + r * 0.9),
      );
      lastError = "";
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : "upload failed";
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, attempt * 1000));
      }
    }
  }

  if (lastError) {
    report("failed", 0, lastError);
    return { error: lastError };
  }

  report("confirming", 0.96);
  const confirmed = await api.confirmUpload(mediaId);
  if (!confirmed.ok) {
    const error = confirmed.error ?? "could not confirm the upload";
    report("failed", 0.96, error);
    return { error };
  }

  report("done", 1);
  return { mediaId };
}

/** Human-readable byte size, for the picker and for size-cap errors. */
export const humanBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/** The `accept` attribute for a file input, per media kind. */
export const acceptFor = (kind: MediaKind) => {
  switch (kind) {
    case "voice_sample":
      return "audio/mpeg,audio/mp4,audio/aac,audio/webm,audio/ogg,audio/wav";
    case "content":
    case "chat_attachment":
      return "image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/webm";
    default:
      return "image/jpeg,image/png,image/webp,image/heic";
  }
};
