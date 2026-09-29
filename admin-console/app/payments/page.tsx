"use client";

import { useCallback, useEffect, useState } from "react";
import { MotionConfig, motion } from "motion/react";
import { FlaskConical, Radio, RotateCw, ShieldAlert, Undo2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { ChoiceTiles } from "../../components/ChoiceTiles";
import { StatusTabs } from "../../components/StatusTabs";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { NumberTicker } from "../../components/ui/number-ticker";
import { Skeleton } from "../../components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { currencySymbol, formatMinor, relativeTime, shortenId } from "../../lib/format";
import { cn } from "../../lib/utils";
import type {
  Cursor,
  PaymentGatewayMode,
  PaymentSettings,
  TopupOrder,
  TopupOrderStatus,
} from "../../lib/types";

type Filter = TopupOrderStatus | "all";

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paid" },
  { value: "created", label: "Awaiting payment" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" },
];

const STATUS_LABEL: Record<TopupOrderStatus, string> = {
  created: "Awaiting payment",
  paid: "Paid",
  failed: "Failed",
  refunded: "Refunded",
};

const STATUS_BADGE: Record<TopupOrderStatus, "outline" | "success" | "destructive" | "secondary"> = {
  created: "outline",
  paid: "success",
  failed: "destructive",
  refunded: "secondary",
};

// Bar order and colours for the status split. Rose (chart-1) is the figure that matters —
// money actually collected; failed stays off red, which this console keeps for takedowns.
const SPLIT: { status: TopupOrderStatus; color: string }[] = [
  { status: "paid", color: "bg-chart-1" },
  { status: "created", color: "bg-chart-2" },
  { status: "refunded", color: "bg-chart-4" },
  { status: "failed", color: "bg-chart-5" },
];

/**
 * The mode switch is a runtime, database-backed toggle — flipping it takes effect
 * immediately for the mobile app (it just calls GET /topup/config before every checkout),
 * with no backend restart and no app rebuild. Switching TO live gets a confirmation dialog
 * since it starts moving real money; switching back to test does not.
 */
function ModeCard({
  settings,
  onSwitch,
}: {
  settings: PaymentSettings | null;
  onSwitch: (mode: PaymentGatewayMode) => void;
}) {
  const [pendingMode, setPendingMode] = useState<PaymentGatewayMode | null>(null);

  const requestSwitch = (next: PaymentGatewayMode) => {
    if (!settings?.mode || next === settings.mode) return;
    if (next === "live") {
      setPendingMode(next);
      return;
    }
    onSwitch(next);
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          How top-ups are charged
          {settings && <span className="font-normal text-muted-foreground"> with {settings.provider}</span>}
        </h2>
        {settings?.mode === "live" && (
          <Badge variant="destructive" className="gap-1">
            <ShieldAlert className="size-3" />
            Live money
          </Badge>
        )}
      </div>

      {!settings ? (
        <div className="mt-3 grid gap-2">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      ) : !settings.mode ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {settings.provider} has no test or live mode, so there is nothing to switch.
        </p>
      ) : (
        <div className="mt-3">
          <ChoiceTiles
            label="Payment mode"
            value={settings.mode}
            onChange={requestSwitch}
            options={[
              {
                value: "test",
                label: "Test",
                icon: FlaskConical,
                blurb: "No real money moves. Safe for QA and app-store review.",
              },
              {
                value: "live",
                label: "Live",
                icon: Radio,
                blurb: "Users are charged for real on every top-up.",
                live: true,
                unavailable: settings.availableModes.includes("live")
                  ? undefined
                  : "Not set up yet. Add RAZORPAY_LIVE_KEY_ID and RAZORPAY_LIVE_KEY_SECRET to the backend environment to turn it on.",
              },
            ]}
          />
          <p className="mt-3 text-xs text-muted-foreground">Changes reach the app on its next checkout.</p>
        </div>
      )}

      <Dialog open={!!pendingMode} onOpenChange={(open) => !open && setPendingMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch to live mode?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Every top-up from this point on moves real money through {settings?.provider}. This takes
            effect immediately for the mobile app — no rebuild or redeploy needed.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingMode(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                onSwitch("live");
                setPendingMode(null);
              }}
            >
              Switch to live
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** What the orders on screen add up to. It only knows the rows loaded so far, and says so. */
function SummaryCard({ orders, loading, more }: { orders: TopupOrder[]; loading: boolean; more: boolean }) {
  const currency = orders[0]?.currency ?? "INR";
  const sum = (s: TopupOrderStatus) => orders.filter((o) => o.status === s).reduce((t, o) => t + o.amountMinor, 0);
  const collected = sum("paid");
  const refunded = sum("refunded");
  const counts = SPLIT.map((s) => ({ ...s, count: orders.filter((o) => o.status === s.status).length }));

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">Collected</h2>
      {loading ? (
        <div className="mt-3 grid gap-3">
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-2 rounded-full" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <>
          <p className="mt-2 font-heading text-3xl font-semibold tracking-tight">
            {currencySymbol(currency)}
            <NumberTicker value={collected / 100} decimalPlaces={collected % 100 ? 2 : 0} className="tracking-tight text-current" />
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            From the {orders.length}
            {more ? "+" : ""} {orders.length === 1 ? "order" : "orders"} shown
            {refunded > 0 && `. ${formatMinor(refunded, currency)} more was paid and then refunded.`}
          </p>

          {orders.length > 0 && (
            <>
              <div className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                {counts
                  .filter((c) => c.count > 0)
                  .map((c, i) => (
                    <motion.div
                      key={c.status}
                      className={cn("h-full first:rounded-l-full last:rounded-r-full", c.color)}
                      initial={{ width: 0 }}
                      animate={{ width: `${(c.count / orders.length) * 100}%` }}
                      transition={{ duration: 0.6, delay: 0.1 + i * 0.08, ease: "easeOut" }}
                    />
                  ))}
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                {counts.map((c) => (
                  <div key={c.status} className="flex items-center gap-2">
                    <span className={cn("size-2 shrink-0 rounded-full", c.color)} aria-hidden />
                    <dt className="flex-1 text-muted-foreground">{STATUS_LABEL[c.status]}</dt>
                    <dd className="font-mono tabular-nums">{c.count}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </>
      )}
    </section>
  );
}

type OrdersPage = { orders: TopupOrder[]; nextCursor: Cursor };
const SETTINGS_KEY = cacheKey("payments", "settings");
const listKey = (status: Filter) => cacheKey("payments", "list", status);

function Payments() {
  const [initial] = useState(() => cacheGet<OrdersPage>(listKey("all")));
  const [settings, setSettings] = useState<PaymentSettings | null>(() => cacheGet<PaymentSettings>(SETTINGS_KEY) ?? null);
  const [orders, setOrders] = useState<TopupOrder[]>(initial?.orders ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [status, setStatus] = useState<Filter>("all");
  const [loading, setLoading] = useState(!initial);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refundTarget, setRefundTarget] = useState<TopupOrder | null>(null);
  const [refunding, setRefunding] = useState(false);

  const loadSettings = useCallback(async () => {
    const res = await api.paymentSettings();
    if (res.ok && res.data) {
      setSettings(res.data);
      cacheSet(SETTINGS_KEY, res.data);
    }
    else toast.error(res.error ?? "Failed to load payment settings");
  }, []);

  const loadOrders = useCallback(async () => {
    const res = await api.topupOrders({ status: status === "all" ? undefined : status, limit: 20 });
    if (res.ok && res.data) {
      setOrders(res.data.orders);
      setNextCursor(res.data.nextCursor);
      cacheSet(listKey(status), res.data);
    } else {
      toast.error(res.error ?? "Failed to load top-up orders");
    }
    setLoading(false);
  }, [status]);

  // Settings load once; switching the status tab only re-fetches the list.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    const hit = cacheGet<OrdersPage>(listKey(status));
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOrders(hit.orders);
      setNextCursor(hit.nextCursor);
    }
    setLoading(true);
    loadOrders();
  }, [loadOrders, status]);

  const refresh = () => {
    setLoading(true);
    loadSettings();
    loadOrders();
  };

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.topupOrders({
      status: status === "all" ? undefined : status,
      cursor: nextCursor,
      limit: 20,
    });
    if (res.ok && res.data) {
      setOrders((prev) => [...prev, ...res.data!.orders]);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load more orders");
    }
    setLoadingMore(false);
  };

  const switchMode = async (mode: PaymentGatewayMode) => {
    const res = await api.setPaymentMode(mode);
    if (res.ok) {
      toast.success(`Switched to ${mode} mode`);
      loadSettings();
    } else {
      toast.error(res.error ?? "Failed to switch mode");
    }
  };

  const confirmRefund = async () => {
    if (!refundTarget) return;
    setRefunding(true);
    const res = await api.refundTopupOrder(refundTarget.id);
    if (res.ok && res.data) {
      const updated = res.data;
      toast.success(`Refunded ${updated.credits} coins`);
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      setRefundTarget(null);
    } else {
      toast.error(res.error ?? "Refund failed");
    }
    setRefunding(false);
  };

  // Skeletons only when there's nothing to show yet; a re-fetch keeps the current rows up.
  const skeleton = loading && orders.length === 0;
  const filterLabel = FILTERS.find((f) => f.value === status)?.label.toLowerCase();

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Payments</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Every wallet top-up users have started, what it collected, and refunds when something goes wrong.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
            <RotateCw className={cn(loading && "animate-spin")} />
            Refresh
          </Button>
        </header>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <section aria-label="Top-up orders" className="min-w-0 space-y-3">
            <StatusTabs id="payment-filter" label="Filter by status" value={status} onChange={setStatus} options={FILTERS} />

            <div className="overflow-x-auto rounded-xl border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">User</TableHead>
                    <TableHead>When</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="pl-6">Status</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {skeleton &&
                    Array.from({ length: 5 }, (_, i) => (
                      <TableRow key={i} className="hover:bg-transparent">
                        <TableCell className="pl-4">
                          <Skeleton className="h-4 w-24" />
                          <Skeleton className="mt-1.5 h-3 w-20" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-3 w-14" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="ml-auto h-4 w-16" />
                          <Skeleton className="mt-1.5 ml-auto h-3 w-12" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-5 w-16 rounded-full" />
                        </TableCell>
                        <TableCell className="pr-4">
                          <Skeleton className="ml-auto h-7 w-20 rounded-full" />
                        </TableCell>
                      </TableRow>
                    ))}

                  {!loading && orders.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={5} className="p-0">
                        <Empty className="py-14">
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              <Wallet />
                            </EmptyMedia>
                            <EmptyTitle>{status === "all" ? "No top-ups yet" : `No ${filterLabel} orders`}</EmptyTitle>
                            <EmptyDescription>
                              {status === "all"
                                ? "Orders appear here as soon as a user starts buying coins in the app."
                                : "Try another status, or look at every order."}
                            </EmptyDescription>
                          </EmptyHeader>
                          {status !== "all" && (
                            <EmptyContent>
                              <Button size="sm" variant="outline" onClick={() => setStatus("all")}>
                                Show all orders
                              </Button>
                            </EmptyContent>
                          )}
                        </Empty>
                      </TableCell>
                    </TableRow>
                  )}

                  {!skeleton &&
                    orders.map((o) => (
                      <TableRow key={o.id} className="animate-in fade-in duration-300">
                        <TableCell className="py-3 pl-4">
                          <p className="font-mono text-xs">{shortenId(o.userId)}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {o.packageId ? `${o.packageId} package` : "Custom amount"}
                          </p>
                        </TableCell>
                        <TableCell
                          className="text-xs whitespace-nowrap text-muted-foreground"
                          title={new Date(o.createdAt).toLocaleString()}
                        >
                          {relativeTime(o.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <p
                            className={cn(
                              "font-mono text-sm font-medium",
                              o.status === "refunded" && "text-muted-foreground line-through",
                            )}
                          >
                            {formatMinor(o.amountMinor, o.currency)}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{o.credits.toLocaleString("en-IN")} coins</p>
                        </TableCell>
                        <TableCell className="pl-6">
                          <div className="flex items-center gap-1.5">
                            <Badge variant={STATUS_BADGE[o.status]}>{STATUS_LABEL[o.status]}</Badge>
                            {o.mode === "live" && (
                              <Badge variant="outline" className="text-[10px]">
                                Live
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 max-w-52 truncate text-xs text-muted-foreground" title={o.failureReason ?? undefined}>
                            {o.status === "failed" && o.failureReason
                              ? o.failureReason
                              : o.status === "refunded" && o.refundedAt
                                ? `Refunded ${relativeTime(o.refundedAt)}`
                                : `via ${o.provider}`}
                          </p>
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          {o.status === "paid" && (
                            <Button size="sm" variant="ghost" onClick={() => setRefundTarget(o)}>
                              <Undo2 />
                              Refund
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>

            {nextCursor && (
              <div className="flex justify-center">
                <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? "Loading…" : "Load more"}
                </Button>
              </div>
            )}
          </section>

          <aside className="grid gap-4 xl:sticky xl:top-0">
            <ModeCard settings={settings} onSwitch={switchMode} />
            <SummaryCard orders={orders} loading={skeleton} more={!!nextCursor} />
          </aside>
        </div>

        <Dialog open={!!refundTarget} onOpenChange={(open) => !open && setRefundTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                Refund {refundTarget ? formatMinor(refundTarget.amountMinor, refundTarget.currency) : ""}?
              </DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Sends the money back through {refundTarget?.provider} and takes the same{" "}
              {refundTarget?.credits.toLocaleString("en-IN")} coins back out of the user&apos;s wallet. It won&apos;t
              go through if they&apos;ve already spent those coins.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRefundTarget(null)} disabled={refunding}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={refunding} onClick={confirmRefund}>
                <Undo2 />
                {refunding ? "Refunding…" : "Refund"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}

export default function PaymentsPage() {
  return <Payments />;
}
