"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { Block, Subscription, TopupOrder, TopupPackage } from "../../lib/types";
import { Badge, Btn, Empty, Note, Panel } from "../ui";

export function WalletPanel({
  onWalletChanged,
}: {
  onWalletChanged: () => void;
}) {
  return (
    <div className="space-y-4">
      <TopupSection onWalletChanged={onWalletChanged} />
      <SubscriptionsSection onWalletChanged={onWalletChanged} />
      <BlocksSection />
    </div>
  );
}

function TopupSection({ onWalletChanged }: { onWalletChanged: () => void }) {
  const [packages, setPackages] = useState<TopupPackage[]>([]);
  const [provider, setProvider] = useState("");
  const [orders, setOrders] = useState<TopupOrder[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, o] = await Promise.all([
      api.topupPackages(),
      api.topupOrders({ limit: 5 }),
    ]);
    setPackages(p.data?.packages ?? []);
    setProvider(p.data?.provider ?? "");
    setOrders(o.data?.orders ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const buy = async (packageId: string) => {
    setBusy(true);
    setNote(null);

    const order = await api.createTopupOrder(packageId);
    if (!order.ok || !order.data) {
      setBusy(false);
      return setNote(`${order.status} · ${order.error}`);
    }

    // In a real app a payment SDK runs here and the PROVIDER calls the webhook. The dev
    // provider has no gateway, so this console plays the provider — which is exactly what
    // the webhook's unauthenticated-by-design contract allows.
    const hook = await api.topupWebhook({
      providerOrderId: order.data.providerOrderId!,
    });
    setBusy(false);

    if (!hook.ok) return setNote(`webhook ${hook.status} · ${hook.error}`);
    setNote(
      hook.data!.credited
        ? `credited ${order.data.credits} — order ${hook.data!.order.status}`
        : "webhook accepted but credited nothing (already settled)",
    );
    onWalletChanged();
    load();
  };

  const replay = async (order: TopupOrder) => {
    if (!order.providerOrderId) return;
    const hook = await api.topupWebhook({ providerOrderId: order.providerOrderId });
    setNote(
      hook.data?.credited
        ? "credited (unexpected — this was a fresh order)"
        : "replayed · credited nothing, as designed",
    );
    onWalletChanged();
    load();
  };

  return (
    <Panel title="Top up" right={<Badge>{provider || "—"}</Badge>}>
      <Note tone="amber">
        No real gateway. The <span className="text-amber">dev</span> provider moves no money
        and refuses to run when the backend has NODE_ENV=production.
      </Note>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {packages.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between border border-line px-3 py-2"
            style={{ borderRadius: 3 }}
          >
            <div>
              <div className="data text-sm text-teal">{p.credits} credits</div>
              <div className="data text-[11px] text-dim">
                {(p.amountMinor / 100).toFixed(2)} {p.currency} · {p.id}
              </div>
            </div>
            <Btn tone="ghost" disabled={busy} onClick={() => buy(p.id)}>
              Buy
            </Btn>
          </div>
        ))}
      </div>

      {note && <Note tone="teal">{note}</Note>}

      {orders.length > 0 && (
        <div className="mt-4">
          <div className="eyebrow mb-1">Recent orders</div>
          <ul className="divide-y divide-line">
            {orders.map((o) => (
              <li key={o.id} className="flex items-center justify-between py-2 text-xs">
                <span className="data text-dim">
                  {o.credits} cr · {o.status}
                </span>
                <button
                  onClick={() => replay(o)}
                  className="data text-dim hover:text-ink"
                  title="Fire the same webhook again — it must credit nothing the second time"
                >
                  replay webhook
                </button>
              </li>
            ))}
          </ul>
          <Note tone="dim">
            Replay a paid order&apos;s webhook to prove idempotency: the wallet must not move.
          </Note>
        </div>
      )}
    </Panel>
  );
}

function SubscriptionsSection({ onWalletChanged }: { onWalletChanged: () => void }) {
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await api.subscriptions({ limit: 20 });
    setSubs(res.data?.subscriptions ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const act = async (
    id: string,
    fn: (id: string) => Promise<{ ok: boolean; status: number; error?: string }>,
  ) => {
    const res = await fn(id);
    setNote(res.ok ? "done" : `${res.status} · ${res.error}`);
    onWalletChanged();
    load();
  };

  return (
    <Panel title="Subscriptions">
      {!loaded ? (
        <Empty>Loading…</Empty>
      ) : subs.length === 0 ? (
        <Empty>None yet.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {subs.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm text-ink">
                    {s.creator?.displayName ?? s.creatorId}
                  </span>
                  {/* `active` is the field to render, not `status` — a cancelled
                      subscription still grants access until it expires. */}
                  <Badge tone={s.active ? "teal" : "dim"}>
                    {s.active ? "active" : "inactive"}
                  </Badge>
                  {s.status === "cancelled" && s.active && <Badge tone="amber">cancelled</Badge>}
                </div>
                <div className="data text-[11px] text-dim">
                  {s.priceCredits} cr · until {new Date(s.expiresAt).toLocaleString()}
                </div>
              </div>
              <div className="flex gap-2">
                {s.status !== "cancelled" && s.active && (
                  <Btn tone="ghost" onClick={() => act(s.id, api.cancelSubscription)}>
                    Cancel
                  </Btn>
                )}
                <Btn tone="ghost" onClick={() => act(s.id, api.renewSubscription)}>
                  Renew
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
      {note && <Note tone="teal">{note}</Note>}
      <Note tone="dim">
        Cancelling gives no refund and no immediate cut-off — access runs to expiresAt.
        Renewing charges today&apos;s price and extends from the current expiry.
      </Note>
    </Panel>
  );
}

function BlocksSection() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await api.blocks({ limit: 20 });
    setBlocks(res.data?.blocks ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  return (
    <Panel title="Blocked accounts">
      {!loaded ? (
        <Empty>Loading…</Empty>
      ) : blocks.length === 0 ? (
        <Empty>Nobody blocked.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {blocks.map((b) => (
            <li key={b.id} className="flex items-center justify-between py-2">
              <div>
                <div className="text-sm text-ink">
                  {b.user?.displayName ?? b.blockedId}
                </div>
                {b.reason && <div className="data text-[11px] text-dim">{b.reason}</div>}
              </div>
              <Btn
                tone="ghost"
                onClick={async () => {
                  await api.unblock(b.id);
                  load();
                }}
              >
                Unblock
              </Btn>
            </li>
          ))}
        </ul>
      )}
      <Note tone="dim">
        Only blocks you created are listed. There is deliberately no way to learn that
        someone has blocked you.
      </Note>
    </Panel>
  );
}
