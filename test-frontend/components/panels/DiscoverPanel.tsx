"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { CreatorCard, Cursor, SessionUser } from "../../lib/types";
import type { Switchboard } from "../../lib/useSwitchboard";
import { Badge, Btn, Empty, Field, MediaThumb, Note, Panel, SelectField, StatusDot } from "../ui";
import { CreatorSheet } from "./CreatorSheet";

const SORTS = ["popular", "new", "price", "online"];

export function DiscoverPanel({
  user,
  sb,
  onWalletChanged,
}: {
  user: SessionUser;
  sb: Switchboard;
  onWalletChanged: () => void;
}) {
  const [creators, setCreators] = useState<CreatorCard[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const [sort, setSort] = useState("popular");
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [language, setLanguage] = useState("");
  const [category, setCategory] = useState("");
  const [maxAudioRate, setMaxAudioRate] = useState("");
  const [hasContent, setHasContent] = useState(false);

  const load = useCallback(
    async (append = false, from: Cursor = null) => {
      const res = await api.creators({
        sort,
        online: onlineOnly,
        language: language.trim() || undefined,
        category: category.trim() || undefined,
        maxAudioRate: maxAudioRate ? Number(maxAudioRate) : undefined,
        hasContent,
        cursor: from,
        limit: 10,
      });
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error ?? "failed to load creators");
        return;
      }
      setError(null);
      setCreators((prev) => (append ? [...prev, ...res.data!.creators] : res.data!.creators));
      setCursor(res.data.nextCursor);
    },
    [sort, onlineOnly, language, category, maxAudioRate, hasContent],
  );

  useEffect(() => {
    // Presence changes constantly, so the feed is re-polled rather than cached.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(() => load(), 6000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <>
      <Panel
        title="Discover creators"
        right={
          <button onClick={() => load()} className="data text-xs text-dim hover:text-ink">
            refresh
          </button>
        }
      >
        <div className="mb-4 grid gap-2 sm:grid-cols-3">
          <SelectField label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </SelectField>
          <Field
            label="Language"
            placeholder="hindi"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          />
          <Field
            label="Category"
            placeholder="music"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
          <Field
            label="Max audio rate"
            placeholder="any"
            inputMode="numeric"
            value={maxAudioRate}
            onChange={(e) => setMaxAudioRate(e.target.value)}
          />
          <div className="flex items-end gap-2">
            <Btn
              tone={onlineOnly ? "teal" : "ghost"}
              onClick={() => setOnlineOnly((v) => !v)}
              className="flex-1"
            >
              Online only
            </Btn>
            <Btn
              tone={hasContent ? "teal" : "ghost"}
              onClick={() => setHasContent((v) => !v)}
              className="flex-1"
            >
              Has content
            </Btn>
          </div>
        </div>

        {sort === "online" && (
          <Note tone="amber">
            sort=online is a filter, not an ordering — presence lives in the API server&apos;s
            memory and cannot be a stable pagination key.
          </Note>
        )}

        {error && <Note tone="alert">{error}</Note>}

        {loading ? (
          <Empty>Loading creators…</Empty>
        ) : creators.length === 0 ? (
          <Empty>
            No approved creators match. Only <span className="text-teal">approved</span>{" "}
            creators are discoverable — seed one, submit a voice sample, then approve it from
            an admin tab.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {creators
              .filter((c) => c.id !== user.id)
              .map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-3 first:pt-0">
                  <MediaThumb
                    url={c.profilePhotoUrl}
                    className="h-12 w-12 shrink-0"
                    label="—"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <StatusDot state={c.online ? "live" : "off"} />
                      <span className="truncate text-sm font-medium text-ink">
                        {c.displayName ?? c.name}
                      </span>
                      {c.age !== null && <Badge>{c.age}</Badge>}
                      {c.stats.contentCount > 0 && (
                        <Badge tone="teal">{c.stats.contentCount} posts</Badge>
                      )}
                    </div>
                    <div className="data mt-0.5 truncate text-xs text-dim">
                      audio <span className="text-teal">{c.pricing.audioPerMinute}</span> ·
                      video <span className="text-teal">{c.pricing.videoPerMinute}</span> ·
                      chat <span className="text-teal">{c.pricing.chatPerMinute}</span> · sub{" "}
                      <span className="text-amber">{c.pricing.subscriptionWeekly}</span>/wk
                    </div>
                    {(c.access.video === "subscribers_only" ||
                      c.access.chat === "subscribers_only" ||
                      c.access.audio === "subscribers_only") && (
                      <div className="mt-1 flex gap-1">
                        {(["audio", "video", "chat"] as const)
                          .filter((f) => c.access[f] === "subscribers_only")
                          .map((f) => (
                            <Badge key={f} tone="amber">
                              {f} · subs
                            </Badge>
                          ))}
                      </div>
                    )}
                  </div>
                  <Btn tone="ghost" onClick={() => setOpenId(c.id)}>
                    Open
                  </Btn>
                </li>
              ))}
          </ul>
        )}

        {cursor && (
          <Btn tone="ghost" className="mt-3 w-full" onClick={() => load(true, cursor)}>
            Load more
          </Btn>
        )}
      </Panel>

      {openId && (
        <CreatorSheet
          creatorId={openId}
          sb={sb}
          onClose={() => setOpenId(null)}
          onWalletChanged={onWalletChanged}
        />
      )}
    </>
  );
}
