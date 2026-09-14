"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { ContentItem, Cursor } from "../../lib/types";
import { Btn, Empty, Note, Panel } from "../ui";
import { ContentCard } from "./ContentCard";

/** The user's home feed: published posts from creators they subscribe to. */
export function FeedPanel({ onWalletChanged }: { onWalletChanged: () => void }) {
  const [items, setItems] = useState<ContentItem[]>([]);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (append = false, from: Cursor = null) => {
    const res = await api.feed({ cursor: from, limit: 10 });
    setLoading(false);
    if (!res.ok || !res.data) return;
    setItems((prev) => (append ? [...prev, ...res.data!.content] : res.data!.content));
    setCursor(res.data.nextCursor);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  return (
    <Panel
      title="Feed"
      right={
        <button onClick={() => load()} className="data text-xs text-dim hover:text-ink">
          refresh
        </button>
      }
    >
      {loading ? (
        <Empty>Loading…</Empty>
      ) : items.length === 0 ? (
        <>
          <Empty>Your feed is empty.</Empty>
          <Note tone="dim">
            The feed only carries creators you subscribe to. Subscribe to one from Discover —
            a paid post from a creator you subscribe to still shows locked, which is the point
            of paid.
          </Note>
        </>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((c) => (
            <ContentCard
              key={c.id}
              item={c}
              onUnlocked={(updated) => {
                setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                onWalletChanged();
              }}
            />
          ))}
        </div>
      )}

      {cursor && (
        <Btn tone="ghost" className="mt-3 w-full" onClick={() => load(true, cursor)}>
          Load more
        </Btn>
      )}
    </Panel>
  );
}
