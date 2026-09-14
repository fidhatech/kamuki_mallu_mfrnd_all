"use client";

import { useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { api } from "../lib/api";

/**
 * Resolves a media id to a presigned view URL and renders it filling its
 * container. Same "admins always pass" entitlement path as `CreatorAvatar`
 * — see there for why no auth branching is needed here. Sizing is entirely
 * up to the caller's `className` (a square thumbnail, a wide cover banner,
 * …) — this component only ever fills `h-full w-full`.
 */
export function ResolvedMedia({
  mediaId,
  className = "aspect-square",
  controls = false,
}: {
  mediaId: string | null;
  className?: string;
  /** Show native playback controls for video — the thumbnail grid wants a silent, inert
   * preview; the full-size dialog wants a real player. */
  controls?: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUrl(null);
    setFailed(false);
    if (!mediaId) return;
    let cancelled = false;
    (async () => {
      const res = await api.viewUrl(mediaId);
      if (cancelled) return;
      if (res.ok && res.data) {
        setUrl(res.data.url);
        setIsVideo(res.data.mimeType.startsWith("video/"));
      } else {
        setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mediaId]);

  if (!mediaId || failed) {
    return (
      <div className={`flex items-center justify-center rounded-lg bg-muted ${className}`}>
        <ImageOff className="h-6 w-6 text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className={`overflow-hidden rounded-lg bg-muted ${className}`}>
      {url ? (
        isVideo ? (
          <video
            src={url}
            className="h-full w-full object-cover"
            controls={controls}
            muted={!controls}
            playsInline
            onError={() => setFailed(true)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- presigned URL, not a static asset Next can optimize
          <img
            src={url}
            alt=""
            className="h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        )
      ) : (
        <div className="h-full w-full animate-pulse bg-muted" />
      )}
    </div>
  );
}

/** One content item's preview (or first media item), square. */
export function ContentThumb({ mediaId }: { mediaId: string | null }) {
  return <ResolvedMedia mediaId={mediaId} />;
}
