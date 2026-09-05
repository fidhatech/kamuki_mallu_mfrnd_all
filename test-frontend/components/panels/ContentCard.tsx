"use client";

import { useState } from "react";
import { api } from "../../lib/api";
import type { ContentItem } from "../../lib/types";
import { Badge, Btn, MediaThumb, Note } from "../ui";

/**
 * One post, rendered from its own entitlement.
 *
 * The rule this component exists to demonstrate: branch on `entitled`, never on
 * `visibility`. A non-entitled viewer's `media` array is empty — there is no URL to leak,
 * broken or otherwise — and what they get instead is the creator's preview, the reason, and
 * the price.
 */
export function ContentCard({
  item,
  onUnlocked,
  ownerView,
  onDeleted,
}: {
  item: ContentItem;
  onUnlocked?: (updated: ContentItem) => void;
  ownerView?: boolean;
  onDeleted?: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const unlock = async () => {
    setBusy(true);
    setNote(null);
    const res = await api.unlockContent(item.id);
    setBusy(false);
    if (!res.ok) {
      setNote(
        res.status === 402
          ? "not enough credits — top up"
          : `${res.status} · ${res.error}`,
      );
      return;
    }
    // 200 means it was already owned and nothing was charged; 201 means it was bought now.
    setNote(res.status === 200 ? "already unlocked — nothing charged" : "unlocked");
    onUnlocked?.(res.data!);
  };

  const remove = async () => {
    if (!confirm("Delete this post?")) return;
    const res = await api.deleteContent(item.id);
    if (res.ok) onDeleted?.(item.id);
  };

  const visTone =
    item.visibility === "paid" ? "amber" : item.visibility === "subscribers" ? "teal" : "dim";

  return (
    <div className="border border-line p-3" style={{ borderRadius: 3 }}>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <Badge tone={visTone}>{item.visibility}</Badge>
        {item.visibility === "paid" && <Badge tone="amber">{item.priceCredits} cr</Badge>}
        {item.unlockMode === "timed" && (
          <Badge tone="amber">{item.unlockDurationHours}h access</Badge>
        )}
        {item.moderationState !== "approved" && (
          <Badge tone={item.moderationState === "rejected" ? "alert" : "dim"}>
            {item.moderationState}
          </Badge>
        )}
        {!item.publishedAt && <Badge>unpublished</Badge>}
      </div>

      {item.entitled ? (
        <div className="grid grid-cols-2 gap-1.5">
          {item.media.map((m) => (
            <MediaThumb
              key={m.mediaId}
              url={m.url}
              mimeType={m.mimeType}
              className="aspect-square w-full"
            />
          ))}
        </div>
      ) : (
        <div className="relative">
          <MediaThumb
            url={item.preview?.url ?? null}
            mimeType={item.preview?.mimeType}
            className="aspect-video w-full opacity-60"
            label="locked"
          />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bg/50">
            <span className="data text-xs uppercase tracking-wider text-amber">
              {item.reason === "unlock_required"
                ? `${item.priceCredits} credits`
                : "subscribers only"}
            </span>
            <span className="data text-[11px] text-dim">{item.mediaCount} item(s)</span>
            {item.reason === "unlock_required" && (
              <Btn tone="amber" onClick={unlock} disabled={busy}>
                {busy ? "Unlocking…" : "Unlock"}
              </Btn>
            )}
          </div>
        </div>
      )}

      {item.caption && <p className="mt-2 text-sm text-ink">{item.caption}</p>}

      <div className="data mt-1.5 flex items-center justify-between text-[11px] text-dim">
        <span>
          {item.stats.viewCount} views · {item.stats.unlockCount} unlocks ·{" "}
          <span className="text-teal">{item.stats.earnedCredits}</span> earned
        </span>
        {ownerView && (
          <button onClick={remove} className="text-dim hover:text-alert">
            delete
          </button>
        )}
      </div>

      {note && <Note tone={note.startsWith("not enough") ? "alert" : "teal"}>{note}</Note>}
    </div>
  );
}
