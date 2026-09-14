"use client";

import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { api } from "../lib/api";

const initialsOf = (label: string) => {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]![0] + parts[parts.length - 1]![0]).toUpperCase();
};

/**
 * Resolves a creator's `profilePhotoId` to a presigned view URL and renders it.
 *
 * `GET /api/media/{id}/view-url` is entitlement-checked, but admins always pass
 * ("Owners and admins always pass" — see the endpoint's own doc comment), so this
 * is the same call the mobile app makes for a peer avatar, just under the admin's
 * own token. Resolved per-mount rather than cached across rows — a presigned URL
 * is only good for minutes, and a creators page is a short list, not a feed.
 */
export function CreatorAvatar({
  profilePhotoId,
  label,
  size = "default",
}: {
  profilePhotoId: string | null;
  label: string;
  size?: "sm" | "default" | "lg";
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(null);
    if (!profilePhotoId) return;
    let cancelled = false;
    (async () => {
      const res = await api.viewUrl(profilePhotoId);
      if (!cancelled && res.ok && res.data) setUrl(res.data.url);
    })();
    return () => {
      cancelled = true;
    };
  }, [profilePhotoId]);

  return (
    <Avatar size={size}>
      {url && <AvatarImage src={url} alt={label} />}
      <AvatarFallback>{initialsOf(label)}</AvatarFallback>
    </Avatar>
  );
}
