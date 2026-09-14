"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { Cursor, Earnings } from "../../lib/types";
import { Btn, Empty, Note, Panel, Stat } from "../ui";

export function EarningsPanel() {
  const [data, setData] = useState<Earnings | null>(null);
  const [cursor, setCursor] = useState<Cursor>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (append = false, from: Cursor = null) => {
    const res = await api.earnings({ cursor: from, limit: 15 });
    setLoading(false);
    if (!res.ok || !res.data) return;
    setData((prev) =>
      append && prev
        ? { ...res.data!, transactions: [...prev.transactions, ...res.data!.transactions] }
        : res.data!,
    );
    setCursor(res.data.nextCursor);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (loading) {
    return (
      <Panel title="Earnings">
        <Empty>Loading…</Empty>
      </Panel>
    );
  }
  if (!data) {
    return (
      <Panel title="Earnings">
        <Empty>Could not load earnings.</Empty>
      </Panel>
    );
  }

  return (
    <Panel
      title="Earnings"
      right={
        <button onClick={() => load()} className="data text-xs text-dim hover:text-ink">
          refresh
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Stat label="Balance" value={data.balance.toLocaleString()} />
        <Stat label="Total earned" value={data.totals.total.toLocaleString()} tone="teal" />
        <Stat label="Calls" value={data.totals.calls} tone="teal" />
        <Stat label="Chat" value={data.totals.chat} tone="teal" />
        <Stat label="Content" value={data.totals.content} tone="teal" />
        <Stat label="Subscriptions" value={data.totals.subscriptions} tone="teal" />
      </div>

      <div className="mt-4">
        <div className="eyebrow mb-1">Ledger</div>
        {data.transactions.length === 0 ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.transactions.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-1.5 text-xs">
                <span className="data text-dim">{t.type}</span>
                <span className="flex items-center gap-3">
                  <span className={`data ${t.amount < 0 ? "text-amber" : "text-teal"}`}>
                    {t.amount > 0 ? "+" : ""}
                    {t.amount}
                  </span>
                  <span className="data w-14 text-right text-dim">{t.balanceAfter}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {cursor && (
        <Btn tone="ghost" className="mt-3 w-full" onClick={() => load(true, cursor)}>
          Load more
        </Btn>
      )}

      <Note tone="dim">
        Totals are gross credits per stream, all time. There is no withdrawal — payouts are a
        later phase.
      </Note>
    </Panel>
  );
}
