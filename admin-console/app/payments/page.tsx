"use client";

import { useCallback, useEffect, useState } from "react";
import { Wallet, RotateCw, ShieldAlert, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Segmented } from "../../components/Segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import { relativeTime, shortenId } from "../../lib/format";
import type {
  Cursor,
  PaymentGatewayMode,
  PaymentSettings,
  TopupOrder,
  TopupOrderStatus,
} from "../../lib/types";

const STATUS_OPTIONS: { value: TopupOrderStatus | "all"; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "created", label: "Created" },
  { value: "paid", label: "Paid" },
  { value: "failed", label: "Failed" },
  { value: "refunded", label: "Refunded" },
];

const STATUS_BADGE: Record<TopupOrderStatus, "outline" | "success" | "destructive" | "secondary"> = {
  created: "outline",
  paid: "success",
  failed: "destructive",
  refunded: "secondary",
};

const CURRENCY_SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£" };

/** amountMinor is the smallest currency unit (paise for INR) — divide by 100 only for
 * display, mirroring TopupPackage.priceLabel on the mobile side (topup_model.dart). */
function formatMinor(amountMinor: number, currency: string): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const major = Math.floor(amountMinor / 100);
  const minor = String(amountMinor % 100).padStart(2, "0");
  return minor === "00" ? `${symbol}${major}` : `${symbol}${major}.${minor}`;
}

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

  if (!settings) return null;

  if (!settings.mode) {
    return (
      <div className="rounded-lg border border-border p-4">
        <p className="text-sm text-muted-foreground">
          The active provider (<span className="font-medium text-foreground">{settings.provider}</span>)
          has no switchable mode.
        </p>
      </div>
    );
  }

  const mode = settings.mode;
  const liveConfigured = settings.availableModes.includes("live");

  const requestSwitch = (next: PaymentGatewayMode) => {
    if (next === mode) return;
    if (next === "live") {
      setPendingMode(next);
      return;
    }
    onSwitch(next);
  };

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Payment mode — {settings.provider}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {mode === "live"
              ? "Live — real money moves through this gateway right now."
              : "Test — no real money moves. Safe for QA and app-store review."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {mode === "live" && (
            <Badge variant="destructive" className="gap-1">
              <ShieldAlert className="size-3" />
              Live
            </Badge>
          )}
          <Segmented
            value={mode}
            onChange={requestSwitch}
            options={settings.availableModes.map((m) => ({
              value: m,
              label: m === "test" ? "Test" : "Live",
            }))}
          />
        </div>
      </div>
      {!liveConfigured && (
        <p className="mt-3 text-xs text-muted-foreground">
          Live mode isn&apos;t available yet — set RAZORPAY_LIVE_KEY_ID / RAZORPAY_LIVE_KEY_SECRET in
          the backend environment to enable it.
        </p>
      )}

      <Dialog open={!!pendingMode} onOpenChange={(open) => !open && setPendingMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch to live mode?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Every top-up from this point on moves real money through {settings.provider}. This takes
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
    </div>
  );
}

function Payments() {
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [orders, setOrders] = useState<TopupOrder[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [status, setStatus] = useState<TopupOrderStatus | "all">("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refundTarget, setRefundTarget] = useState<TopupOrder | null>(null);
  const [refunding, setRefunding] = useState(false);

  const loadSettings = useCallback(async () => {
    const res = await api.paymentSettings();
    if (res.ok && res.data) setSettings(res.data);
    else toast.error(res.error ?? "Failed to load payment settings");
  }, []);

  const loadOrders = useCallback(async () => {
    const res = await api.topupOrders({ status: status === "all" ? undefined : status, limit: 20 });
    if (res.ok && res.data) {
      setOrders(res.data.orders);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load top-up orders");
    }
    setLoading(false);
  }, [status]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    loadSettings();
    loadOrders();
  }, [loadOrders, loadSettings]);

  const refresh = () => {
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

  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Payments</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Wallet top-up orders, the active gateway mode, and refunds.
        </p>
      </header>

      <ModeCard settings={settings} onSwitch={switchMode} />

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={status}
          onValueChange={(v) => setStatus((v ?? "all") as TopupOrderStatus | "all")}
        >
          <SelectTrigger size="sm" className="w-48">
            <SelectValue>{(v: string) => STATUS_OPTIONS.find((o) => o.value === v)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button size="icon-sm" variant="ghost" onClick={refresh} aria-label="Refresh" className="ml-auto">
          <RotateCw />
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>User</TableHead>
              <TableHead>Package</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && orders.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Wallet />
                      </EmptyMedia>
                      <EmptyTitle>No top-up orders</EmptyTitle>
                      <EmptyDescription>
                        {status !== "all" ? "Nothing with this status yet." : "Nobody has topped up yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {orders.map((o) => (
              <TableRow key={o.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell
                  className="font-mono text-xs whitespace-nowrap text-muted-foreground"
                  title={new Date(o.createdAt).toLocaleString()}
                >
                  {relativeTime(o.createdAt)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {shortenId(o.userId)}
                </TableCell>
                <TableCell className="text-sm">
                  {o.credits} coins
                  {o.packageId && <span className="text-muted-foreground"> · {o.packageId}</span>}
                </TableCell>
                <TableCell className="text-sm">{formatMinor(o.amountMinor, o.currency)}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {o.provider}
                  {o.mode === "live" && (
                    <Badge variant="destructive" className="ml-1.5 align-middle text-[10px]">
                      live
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={STATUS_BADGE[o.status]}>{o.status}</Badge>
                  {o.status === "failed" && o.failureReason && (
                    <p className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground" title={o.failureReason}>
                      {o.failureReason}
                    </p>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {o.status === "paid" && (
                    <Button size="sm" variant="outline" onClick={() => setRefundTarget(o)}>
                      <Undo2 />
                      Refund
                    </Button>
                  )}
                  {o.status === "refunded" && o.refundedAt && (
                    <span className="text-xs text-muted-foreground">
                      Refunded {relativeTime(o.refundedAt)}
                    </span>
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

      <Dialog open={!!refundTarget} onOpenChange={(open) => !open && setRefundTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund {refundTarget?.credits} coins?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Refunds {refundTarget ? formatMinor(refundTarget.amountMinor, refundTarget.currency) : ""}{" "}
            through {refundTarget?.provider} and debits the same {refundTarget?.credits} coins back out
            of the user&apos;s wallet. Blocked if those coins have already been spent.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRefundTarget(null)} disabled={refunding}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={refunding} onClick={confirmRefund}>
              {refunding ? "Refunding…" : "Refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PaymentsPage() {
  return <Payments />;
}
