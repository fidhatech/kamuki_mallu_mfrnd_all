"use client";

import { useCallback, useEffect, useState } from "react";
import { Banknote, RotateCw, ShieldAlert, Undo2, Send, RefreshCw } from "lucide-react";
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
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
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
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import { relativeTime, shortenId } from "../../lib/format";
import type {
  Cursor,
  PayoutPolicy,
  PayoutProvider,
  PayoutSettings,
  WithdrawalRequest,
  WithdrawalStatus,
} from "../../lib/types";

const STATUS_OPTIONS: { value: WithdrawalStatus | "all"; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "processing", label: "Processing" },
  { value: "paid", label: "Paid" },
  { value: "rejected", label: "Rejected" },
  { value: "failed", label: "Failed" },
  { value: "cancelled", label: "Cancelled" },
];

const STATUS_BADGE: Record<WithdrawalStatus, "outline" | "success" | "destructive" | "secondary"> = {
  pending: "outline",
  processing: "secondary",
  paid: "success",
  rejected: "destructive",
  failed: "destructive",
  cancelled: "secondary",
};

const CURRENCY_SYMBOLS: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£" };

function formatMinor(amountMinor: number, currency: string): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const major = Math.floor(amountMinor / 100);
  const minor = String(amountMinor % 100).padStart(2, "0");
  return minor === "00" ? `${symbol}${major}` : `${symbol}${major}.${minor}`;
}

/**
 * Unlike the topup mode switch, `manual` is the safe default here — RazorpayX Fund Account
 * Validation has no sandbox equivalent, so there is no "test" mode to fall back to. The
 * confirm dialog goes on switching INTO razorpayx, the one that starts moving real money.
 */
function ProviderCard({
  settings,
  onSwitch,
}: {
  settings: PayoutSettings | null;
  onSwitch: (provider: PayoutProvider) => void;
}) {
  const [pending, setPending] = useState<PayoutProvider | null>(null);
  if (!settings) return null;

  const razorpayxConfigured = settings.availableProviders.includes("razorpayx");

  const requestSwitch = (next: PayoutProvider) => {
    if (next === settings.provider) return;
    if (next === "razorpayx") {
      setPending(next);
      return;
    }
    onSwitch(next);
  };

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Payout provider</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {settings.provider === "razorpayx"
              ? "RazorpayX — sending moves real money automatically."
              : "Manual — sending marks a request in progress; you transfer the money yourself and mark it paid."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {settings.provider === "razorpayx" && (
            <Badge variant="destructive" className="gap-1">
              <ShieldAlert className="size-3" />
              Live
            </Badge>
          )}
          <Segmented
            value={settings.provider}
            onChange={requestSwitch}
            options={[
              { value: "manual", label: "Manual" },
              { value: "razorpayx", label: "RazorpayX" },
            ]}
          />
        </div>
      </div>
      {!razorpayxConfigured && (
        <p className="mt-3 text-xs text-muted-foreground">
          RazorpayX isn&apos;t available yet — set RAZORPAYX_KEY_ID / RAZORPAYX_KEY_SECRET /
          RAZORPAYX_ACCOUNT_NUMBER in the backend environment to enable it.
        </p>
      )}

      <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Switch to RazorpayX?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Every payout sent from this point on moves real money through RazorpayX. This takes
            effect immediately — no rebuild or redeploy needed.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                onSwitch("razorpayx");
                setPending(null);
              }}
            >
              Switch to RazorpayX
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PolicyCard({ policy, onSave }: { policy: PayoutPolicy | null; onSave: (next: Partial<PayoutPolicy>) => Promise<void> }) {
  const [minimumCredits, setMinimumCredits] = useState("");
  const [creditToMinor, setCreditToMinor] = useState("");
  const [feeMinor, setFeeMinor] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!policy) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMinimumCredits(String(policy.minimumCredits));
    setCreditToMinor(String(policy.creditToMinor));
    setFeeMinor(String(policy.feeMinor));
  }, [policy]);

  if (!policy) return null;

  const dirty =
    minimumCredits !== String(policy.minimumCredits) ||
    creditToMinor !== String(policy.creditToMinor) ||
    feeMinor !== String(policy.feeMinor);

  const save = async () => {
    setSaving(true);
    await onSave({
      minimumCredits: Number(minimumCredits),
      creditToMinor: Number(creditToMinor),
      feeMinor: Number(feeMinor),
    });
    setSaving(false);
  };

  return (
    <div className="rounded-lg border border-border p-4">
      <p className="text-sm font-medium">Withdrawal policy</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Takes effect immediately for every creator — no redeploy needed.
      </p>
      <div className="mt-3 grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor="minimumCredits" className="text-xs text-muted-foreground">
            Minimum coins
          </Label>
          <Input
            id="minimumCredits"
            type="number"
            min={0}
            value={minimumCredits}
            onChange={(e) => setMinimumCredits(e.target.value)}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor="creditToMinor" className="text-xs text-muted-foreground">
            Paise per coin
          </Label>
          <Input
            id="creditToMinor"
            type="number"
            min={0}
            value={creditToMinor}
            onChange={(e) => setCreditToMinor(e.target.value)}
            className="mt-1"
          />
        </div>
        <div>
          <Label htmlFor="feeMinor" className="text-xs text-muted-foreground">
            Fee (paise)
          </Label>
          <Input
            id="feeMinor"
            type="number"
            min={0}
            value={feeMinor}
            onChange={(e) => setFeeMinor(e.target.value)}
            className="mt-1"
          />
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" disabled={!dirty || saving} onClick={save}>
          {saving ? "Saving…" : "Save policy"}
        </Button>
      </div>
    </div>
  );
}

function Payouts() {
  const [settings, setSettings] = useState<PayoutSettings | null>(null);
  const [policy, setPolicy] = useState<PayoutPolicy | null>(null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [status, setStatus] = useState<WithdrawalStatus | "all">("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [sendTarget, setSendTarget] = useState<WithdrawalRequest | null>(null);
  const [rejectTarget, setRejectTarget] = useState<WithdrawalRequest | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    const res = await api.payoutSettings();
    if (res.ok && res.data) setSettings(res.data);
    else toast.error(res.error ?? "Failed to load payout settings");
  }, []);

  const loadPolicy = useCallback(async () => {
    const res = await api.payoutPolicy();
    if (res.ok && res.data) setPolicy(res.data);
    else toast.error(res.error ?? "Failed to load withdrawal policy");
  }, []);

  const loadWithdrawals = useCallback(async () => {
    const res = await api.withdrawals({ status: status === "all" ? undefined : status, limit: 20 });
    if (res.ok && res.data) {
      setWithdrawals(res.data.withdrawals);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load withdrawals");
    }
    setLoading(false);
  }, [status]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    loadSettings();
    loadPolicy();
    loadWithdrawals();
  }, [loadSettings, loadPolicy, loadWithdrawals]);

  const refresh = () => {
    loadSettings();
    loadPolicy();
    loadWithdrawals();
  };

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.withdrawals({ status: status === "all" ? undefined : status, cursor: nextCursor, limit: 20 });
    if (res.ok && res.data) {
      setWithdrawals((prev) => [...prev, ...res.data!.withdrawals]);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load more withdrawals");
    }
    setLoadingMore(false);
  };

  const switchProvider = async (provider: PayoutProvider) => {
    const res = await api.setPayoutProvider(provider);
    if (res.ok) {
      toast.success(provider === "razorpayx" ? "Switched to RazorpayX" : "Switched to manual payouts");
      loadSettings();
    } else {
      toast.error(res.error ?? "Failed to switch provider");
    }
  };

  const savePolicy = async (next: Partial<PayoutPolicy>) => {
    const res = await api.setPayoutPolicy(next);
    if (res.ok && res.data) {
      toast.success("Policy updated");
      setPolicy(res.data);
    } else {
      toast.error(res.error ?? "Failed to update policy");
    }
  };

  const replace = (updated: WithdrawalRequest) =>
    setWithdrawals((prev) => prev.map((w) => (w.id === updated.id ? updated : w)));

  const confirmSend = async () => {
    if (!sendTarget) return;
    setBusyId(sendTarget.id);
    const res = await api.sendWithdrawal(sendTarget.id);
    if (res.ok && res.data) {
      toast.success("Payout sent");
      replace(res.data);
      setSendTarget(null);
    } else {
      toast.error(res.error ?? "Failed to send payout");
    }
    setBusyId(null);
  };

  const confirmReject = async () => {
    if (!rejectTarget || !reason.trim()) return;
    setBusyId(rejectTarget.id);
    const res = await api.rejectWithdrawal(rejectTarget.id, reason.trim());
    if (res.ok && res.data) {
      toast.success("Payout rejected");
      replace(res.data);
      setRejectTarget(null);
      setReason("");
    } else {
      toast.error(res.error ?? "Failed to reject payout");
    }
    setBusyId(null);
  };

  const markPaid = async (w: WithdrawalRequest) => {
    setBusyId(w.id);
    const res = await api.markPaidWithdrawal(w.id);
    if (res.ok && res.data) {
      toast.success("Marked paid");
      replace(res.data);
    } else {
      toast.error(res.error ?? "Failed to mark paid");
    }
    setBusyId(null);
  };

  const reconcile = async (w: WithdrawalRequest) => {
    setBusyId(w.id);
    const res = await api.reconcileWithdrawal(w.id);
    if (res.ok && res.data) {
      toast.success(res.data.status === "processing" ? "Still in progress at RazorpayX" : `Now ${res.data.status}`);
      replace(res.data);
    } else {
      toast.error(res.error ?? "Failed to reconcile");
    }
    setBusyId(null);
  };

  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Payouts</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Creator withdrawal requests, the active payout provider, and the withdrawal policy.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        <ProviderCard settings={settings} onSwitch={switchProvider} />
        <PolicyCard policy={policy} onSave={savePolicy} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus((v ?? "all") as WithdrawalStatus | "all")}>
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
              <TableHead>Requested</TableHead>
              <TableHead>Creator</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Method</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && withdrawals.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Banknote />
                      </EmptyMedia>
                      <EmptyTitle>No withdrawal requests</EmptyTitle>
                      <EmptyDescription>
                        {status !== "all" ? "Nothing with this status yet." : "No creator has requested a payout yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {withdrawals.map((w) => (
              <TableRow key={w.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell
                  className="font-mono text-xs whitespace-nowrap text-muted-foreground"
                  title={new Date(w.requestedAt).toLocaleString()}
                >
                  {relativeTime(w.requestedAt)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{shortenId(w.userId)}</TableCell>
                <TableCell className="text-sm">
                  {w.credits} coins <span className="text-muted-foreground">· {formatMinor(w.amountMinor, w.currency)}</span>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{w.payoutMethodLabel}</TableCell>
                <TableCell>
                  <Badge variant={STATUS_BADGE[w.status]}>{w.status}</Badge>
                  {(w.status === "rejected" || w.status === "failed") && w.rejectionReason && (
                    <p className="mt-0.5 max-w-48 truncate text-xs text-muted-foreground" title={w.rejectionReason}>
                      {w.rejectionReason}
                    </p>
                  )}
                  {w.status === "paid" && w.settledAt && (
                    <p className="mt-0.5 text-xs text-muted-foreground">Paid {relativeTime(w.settledAt)}</p>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    {w.status === "pending" && (
                      <>
                        <Button size="sm" variant="outline" disabled={busyId === w.id} onClick={() => setRejectTarget(w)}>
                          Reject
                        </Button>
                        <Button size="sm" disabled={busyId === w.id} onClick={() => setSendTarget(w)}>
                          <Send />
                          Send
                        </Button>
                      </>
                    )}
                    {w.status === "processing" && w.provider === "manual" && (
                      <Button size="sm" disabled={busyId === w.id} onClick={() => markPaid(w)}>
                        Mark paid
                      </Button>
                    )}
                    {w.status === "processing" && w.provider === "razorpayx" && (
                      <Button size="sm" variant="outline" disabled={busyId === w.id} onClick={() => reconcile(w)}>
                        <RefreshCw />
                        Reconcile
                      </Button>
                    )}
                  </div>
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

      <Dialog open={!!sendTarget} onOpenChange={(open) => !open && setSendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send {sendTarget?.credits} coins?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {sendTarget?.provider === "razorpayx"
              ? `Sends ${sendTarget ? formatMinor(sendTarget.amountMinor, sendTarget.currency) : ""} through RazorpayX to ${sendTarget?.payoutMethodLabel}. This moves real money.`
              : `Marks this request in progress. You'll transfer ${sendTarget ? formatMinor(sendTarget.amountMinor, sendTarget.currency) : ""} to ${sendTarget?.payoutMethodLabel} yourself and mark it paid once it's done.`}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSendTarget(null)} disabled={busyId === sendTarget?.id}>
              Cancel
            </Button>
            <Button disabled={busyId === sendTarget?.id} onClick={confirmSend}>
              {busyId === sendTarget?.id ? "Sending…" : "Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!rejectTarget}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTarget(null);
            setReason("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject {rejectTarget?.credits} coins?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">The held coins return to the creator&apos;s balance.</p>
          <Textarea
            placeholder="Reason the creator will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)} disabled={busyId === rejectTarget?.id}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!reason.trim() || busyId === rejectTarget?.id}
              onClick={confirmReject}
            >
              <Undo2 />
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PayoutsPage() {
  return <Payouts />;
}
