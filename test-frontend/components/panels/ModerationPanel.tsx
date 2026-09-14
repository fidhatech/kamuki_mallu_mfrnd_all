"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { AdminContent, AdminCreator, PlatformStats } from "../../lib/types";
import { Badge, Btn, Empty, MediaThumb, Note, Panel, Stat } from "../ui";

/**
 * The admin surface.
 *
 * Moderation here is **reactive**: every creator is live from signup and every post is
 * published the moment it is created. Nothing on this screen is a queue waiting for
 * approval — it lists what exists so an admin can take something down, and put it back.
 */
export function ModerationPanel() {
  const [creators, setCreators] = useState<AdminCreator[]>([]);
  const [content, setContent] = useState<AdminContent[]>([]);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [downOnly, setDownOnly] = useState(false);
  const [sampleUrls, setSampleUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const state = downOnly ? "rejected" : undefined;
    const [c, k, s] = await Promise.all([
      api.adminCreators({ limit: 30, state }),
      api.adminContent({ limit: 30, state }),
      api.stats(),
    ]);
    setCreators(c.data?.creators ?? []);
    setContent(k.data?.content ?? []);
    setStats(s.data ?? null);
  }, [downOnly]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const playSample = async (mediaId: string) => {
    const res = await api.viewUrl(mediaId);
    if (res.ok && res.data) {
      setSampleUrls((prev) => ({ ...prev, [mediaId]: res.data!.url }));
    }
  };

  const act = async (
    label: string,
    fn: () => Promise<{ ok: boolean; status: number; error?: string }>,
  ) => {
    const res = await fn();
    setNote(res.ok ? `${label} ok` : `${res.status} · ${res.error}`);
    load();
  };

  const askReason = (what: string) => {
    const reason = prompt(`Why is this ${what} being taken down? It is required.`);
    return reason && reason.trim() ? reason.trim() : null;
  };

  return (
    <div className="space-y-4">
      <Note tone="amber">
        Moderation is reactive — creators are live from signup and posts publish immediately.
        This page takes things down after the fact; nothing here is waiting for approval.
      </Note>

      {stats && (
        <Panel title="Platform">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Users" value={stats.users} />
            <Stat label="Creators" value={stats.creators} />
            <Stat label="Live" value={stats.liveCreators} tone="teal" />
            <Stat label="Suspended" value={stats.suspendedCreators} tone="amber" />
            <Stat label="Posts" value={stats.content.total} />
            <Stat label="Taken down" value={stats.content.takenDown} tone="amber" />
            <Stat label="Active subs" value={stats.activeSubscriptions} />
            <Stat label="Chat sessions" value={stats.chatSessions} />
            <Stat
              label="Credits in circulation"
              value={stats.creditsInCirculation.toLocaleString()}
            />
            <Stat label="Earned · calls" value={stats.creatorEarnings.calls} tone="teal" />
            <Stat label="Earned · chat" value={stats.creatorEarnings.chat} tone="teal" />
            <Stat
              label="Earned · content"
              value={stats.creatorEarnings.content}
              tone="teal"
            />
          </div>
          <Note tone="dim">
            Creator earnings are gross credits paid out — spend, not revenue. There is no
            real money in the system.
          </Note>
        </Panel>
      )}

      <div className="flex gap-2">
        <Btn tone={downOnly ? "amber" : "ghost"} onClick={() => setDownOnly((v) => !v)}>
          {downOnly ? "Showing taken down only" : "Show everything"}
        </Btn>
        <Btn tone="ghost" onClick={load}>
          Refresh
        </Btn>
      </div>

      <Panel title={`Creators · ${creators.length}`}>
        {creators.length === 0 ? (
          <Empty>{downOnly ? "Nobody is suspended." : "No creators yet."}</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {creators.map((c) => (
              <li key={c.userId} className="space-y-2 py-3 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">
                    {c.displayName ?? c.name ?? c.userId}
                  </span>
                  <span className="data text-xs text-dim">{c.phone}</span>
                  <Badge tone={c.live ? "teal" : "alert"}>
                    {c.live ? "live" : "suspended"}
                  </Badge>
                  <span className="data text-[11px] text-dim">
                    {c.stats.subscriberCount} subs · {c.stats.contentCount} posts
                  </span>
                </div>
                <div className="data text-xs text-dim">
                  audio {c.pricing.audioPerMinute} · video {c.pricing.videoPerMinute} · chat{" "}
                  {c.pricing.chatPerMinute} · sub {c.pricing.subscriptionWeekly}/wk
                </div>
                {!c.live && c.verification.rejectionReason && (
                  <Note tone="alert">reason: {c.verification.rejectionReason}</Note>
                )}

                {c.verification.voiceSampleId &&
                  (sampleUrls[c.verification.voiceSampleId] ? (
                    <MediaThumb
                      url={sampleUrls[c.verification.voiceSampleId]}
                      mimeType="audio/mpeg"
                    />
                  ) : (
                    <button
                      onClick={() => playSample(c.verification.voiceSampleId!)}
                      className="data text-xs text-teal hover:underline"
                    >
                      load voice sample
                    </button>
                  ))}

                <div className="flex gap-2">
                  {c.live ? (
                    <Btn
                      tone="alert"
                      onClick={() => {
                        const reason = askReason("creator");
                        if (reason) act("suspend", () => api.suspendCreator(c.userId, reason));
                      }}
                    >
                      Suspend
                    </Btn>
                  ) : (
                    <Btn
                      tone="teal"
                      onClick={() => act("restore", () => api.restoreCreator(c.userId))}
                    >
                      Restore
                    </Btn>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Note tone="dim">
          Suspending removes them from discovery and closes the call and chat paths at once,
          because accessService reads the same state. Their photo and voice sample are hidden
          too. Subscriptions and wallets are untouched — this is visibility, not a refund.
        </Note>
      </Panel>

      <Panel title={`Content · ${content.length}`}>
        {content.length === 0 ? (
          <Empty>{downOnly ? "Nothing is taken down." : "No posts yet."}</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {content.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-2 py-3 first:pt-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Badge tone={k.visibility === "paid" ? "amber" : "dim"}>
                      {k.visibility}
                    </Badge>
                    {k.priceCredits !== null && <Badge tone="amber">{k.priceCredits} cr</Badge>}
                    <Badge tone={k.live ? "teal" : "alert"}>{k.live ? "live" : "down"}</Badge>
                    <span className="data text-xs text-dim">
                      {k.mediaIds.length} item(s)
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm text-ink">{k.caption ?? "—"}</p>
                </div>
                <div className="flex gap-2">
                  {k.live ? (
                    <Btn
                      tone="alert"
                      onClick={() => {
                        const reason = askReason("post");
                        if (reason) act("takedown", () => api.takedownContent(k.id, reason));
                      }}
                    >
                      Take down
                    </Btn>
                  ) : (
                    <Btn
                      tone="teal"
                      onClick={() => act("restore", () => api.restoreContent(k.id))}
                    >
                      Restore
                    </Btn>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Note tone="dim">
          Restoring a post issues a NEW publish time, so it returns to the top of the feed
          rather than back into history where nobody would see it.
        </Note>
      </Panel>

      {note && <Note tone="teal">{note}</Note>}
    </div>
  );
}
