"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { PendingContent, PendingCreator, PlatformStats } from "../../lib/types";
import { Badge, Btn, Empty, MediaThumb, Note, Panel, Stat } from "../ui";

/**
 * The admin surface. Nothing a creator uploads is visible to users until it passes through
 * here — a creator stays invisible until approved, and a post stays unpublished — so this
 * tab is a required step in any end-to-end run, not an optional extra.
 */
export function ModerationPanel() {
  const [creators, setCreators] = useState<PendingCreator[]>([]);
  const [content, setContent] = useState<PendingContent[]>([]);
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sampleUrls, setSampleUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const [c, k, s] = await Promise.all([
      api.pendingCreators({ limit: 20 }),
      api.pendingContent({ limit: 20 }),
      api.stats(),
    ]);
    setCreators(c.data?.creators ?? []);
    setContent(k.data?.content ?? []);
    setStats(s.data ?? null);
  }, []);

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

  const review = async (
    label: string,
    fn: () => Promise<{ ok: boolean; status: number; error?: string }>,
  ) => {
    const res = await fn();
    setNote(res.ok ? `${label} ok` : `${res.status} · ${res.error}`);
    load();
  };

  const rejectReason = () => {
    const reason = prompt("Reason — the creator sees this, and it is required.");
    return reason && reason.trim() ? reason.trim() : null;
  };

  return (
    <div className="space-y-4">
      {stats && (
        <Panel title="Platform">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Users" value={stats.users} />
            <Stat label="Creators" value={stats.creators} />
            <Stat label="Approved" value={stats.approvedCreators} tone="teal" />
            <Stat label="Awaiting review" value={stats.pendingCreators} tone="amber" />
            <Stat label="Posts" value={stats.content.total} />
            <Stat label="Posts pending" value={stats.content.pending} tone="amber" />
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

      <Panel
        title={`Creator verification queue · ${creators.length}`}
        right={
          <button onClick={load} className="data text-xs text-dim hover:text-ink">
            refresh
          </button>
        }
      >
        {creators.length === 0 ? (
          <Empty>Nothing waiting for review.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {creators.map((c) => (
              <li key={c.userId} className="space-y-2 py-3 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">
                    {c.displayName ?? c.name ?? c.userId}
                  </span>
                  <span className="data text-xs text-dim">{c.phone}</span>
                  <Badge tone="amber">{c.verification.state}</Badge>
                </div>
                <div className="data text-xs text-dim">
                  audio {c.pricing.audioPerMinute} · video {c.pricing.videoPerMinute} · chat{" "}
                  {c.pricing.chatPerMinute} · sub {c.pricing.subscriptionWeekly}/wk
                </div>
                {c.bio && <p className="text-sm text-dim">{c.bio}</p>}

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
                  <Btn
                    tone="teal"
                    onClick={() => review("approve", () => api.approveCreator(c.userId))}
                  >
                    Approve
                  </Btn>
                  <Btn
                    tone="alert"
                    onClick={() => {
                      const reason = rejectReason();
                      if (reason) review("reject", () => api.rejectCreator(c.userId, reason));
                    }}
                  >
                    Reject
                  </Btn>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Note tone="dim">
          Approving also clears their photo and voice sample for public viewing — without
          that, media uploads as pending and nothing would ever make it visible.
        </Note>
      </Panel>

      <Panel title={`Content queue · ${content.length}`}>
        {content.length === 0 ? (
          <Empty>No posts waiting for review.</Empty>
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
                    <span className="data text-xs text-dim">
                      {k.mediaIds.length} item(s)
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm text-ink">{k.caption ?? "—"}</p>
                </div>
                <div className="flex gap-2">
                  <Btn
                    tone="teal"
                    onClick={() => review("approve", () => api.approveContent(k.id))}
                  >
                    Approve
                  </Btn>
                  <Btn
                    tone="alert"
                    onClick={() => {
                      const reason = rejectReason();
                      if (reason) review("reject", () => api.rejectContent(k.id, reason));
                    }}
                  >
                    Reject
                  </Btn>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {note && <Note tone="teal">{note}</Note>}
    </div>
  );
}
