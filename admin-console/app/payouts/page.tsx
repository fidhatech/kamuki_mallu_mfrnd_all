"use client";

import { useCallback, useEffect, useState } from "react";
import { MotionConfig } from "motion/react";
import { Banknote, Check, Hand, RotateCw, ShieldAlert, Undo2, Send, RefreshCw, TriangleAlert, Zap } from "lucide-react";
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
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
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
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { currencySymbol, formatMinor, relativeTime, shortenId } from "../../lib/format";
import { cn } from "../../lib/utils";
import type {
  Cursor,
  PayoutPolicy,
  PayoutProvider,
  PayoutSettings,
  WithdrawalRequest,
  WithdrawalStatus,
} from "../../lib/types";

type Filter = WithdrawalStatus | "all";

// The queue opens on the requests that need someone, not on history. Rejected and cancelled
// are terminal and rarely searched for on their own, so they live under "All" rather than
// crowding the filter row past what a segmented control reads well at.
const FILTERS: { value: Filter; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "processing", label: "In progress" },
  { value: "failed", label: "Failed" },
  { value: "paid", label: "Paid" },
  { value: "all", label: "All" },
];

const STATUS_LABEL: Record<WithdrawalStatus, string> = {
  pending: "Pending",
  processing: "In progress",
  paid: "Paid",
  rejected: "Rejected",
  failed: "Failed",
  cancelled: "Cancelled",
};

const STATUS_BADGE: Record<WithdrawalStatus, "outline" | "success" | "destructive" | "secondary"> = {
  pending: "outline",
  processing: "secondary",
  paid: "success",
  rejected: "destructive",
  failed: "destructive",
  cancelled: "secondary",
};

// Mirrors payoutMinorFor in backend/src/services/payoutService.js — the fee is a percent of the
// withdrawal's value, rounded to the nearest paisa, and the payout never goes negative.
const feeMinorFor = (grossMinor: number, feePercent: number) => Math.round((grossMinor * feePercent) / 100);

// Coins are whole numbers; a fractional value would only fail later at the API.
const parseCount = (value: string) => (/^\d+$/.test(value) ? Number(value) : null);

/** "1.50" → 150 paise. Admins think in rupees; the API stores paise. */
const parseRupees = (value: string) => (/^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null);

/** 0 to 100, at most two decimals. */
const parsePercent = (value: string) =>
  /^\d+(\.\d{1,2})?$/.test(value) && Number(value) <= 100 ? Number(value) : null;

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

  const requestSwitch = (next: PayoutProvider) => {
    if (!settings || next === settings.provider) return;
    if (next === "razorpayx") {
      setPending(next);
      return;
    }
    onSwitch(next);
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">How creators get paid</h2>
        {settings?.provider === "razorpayx" && (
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
      ) : (
        <div className="mt-3">
          <ChoiceTiles
            label="Payout provider"
            value={settings.provider}
            onChange={requestSwitch}
            options={[
              {
                value: "manual",
                label: "Manual",
                icon: Hand,
                blurb: "You transfer the money yourself, then mark each request paid.",
              },
              {
                value: "razorpayx",
                label: "RazorpayX",
                icon: Zap,
                blurb: "Sending a request pays the creator automatically.",
                live: true,
                unavailable: settings.availableProviders.includes("razorpayx")
                  ? undefined
                  : "Not set up yet. Add RAZORPAYX_KEY_ID, RAZORPAYX_KEY_SECRET and RAZORPAYX_ACCOUNT_NUMBER to the backend environment to turn it on.",
              },
            ]}
          />
        </div>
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
    </section>
  );
}

function PolicyField({
  id,
  label,
  unit,
  value,
  onChange,
  hint,
  prefix,
  parse = parseCount,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  prefix?: string;
  parse?: (v: string) => number | null;
}) {
  const invalid = parse(value) === null;
  return (
    <div className="grid grid-cols-[1fr_8.5rem] items-center gap-x-3 gap-y-0.5">
      <Label htmlFor={id} className="text-sm font-normal">
        {label}
      </Label>
      <div className="relative row-span-2">
        <Input
          id={id}
          inputMode={parse === parseCount ? "numeric" : "decimal"}
          value={value}
          aria-invalid={invalid}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => onChange(e.target.value.trim())}
          className={cn("pr-14 text-right font-mono", prefix && "pl-7")}
        />
        {prefix && (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm text-muted-foreground">
            {prefix}
          </span>
        )}
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
          {unit}
        </span>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

function PolicyCard({ policy, onSave }: { policy: PayoutPolicy | null; onSave: (next: Partial<PayoutPolicy>) => Promise<void> }) {
  const [minimumCredits, setMinimumCredits] = useState("");
  const [rateCoins, setRateCoins] = useState("");
  const [rateRupees, setRateRupees] = useState("");
  const [feePercent, setFeePercent] = useState("");
  const [saving, setSaving] = useState(false);

  const reset = useCallback(() => {
    if (!policy) return;
    setMinimumCredits(String(policy.minimumCredits));
    setRateCoins(String(policy.payoutRate.credits));
    setRateRupees(String(policy.payoutRate.amountMinor / 100));
    setFeePercent(String(policy.feePercent ?? 0));
  }, [policy]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    reset();
  }, [reset]);

  if (!policy) {
    return (
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Withdrawal rules</h2>
        <div className="mt-4 grid gap-3">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-28 rounded-lg" />
        </div>
      </section>
    );
  }

  const min = parseCount(minimumCredits);
  const coins = parseCount(rateCoins);
  const amount = rateRupees === "0" ? 0 : parseRupees(rateRupees);
  const rate = coins !== null && coins >= 1 && amount !== null ? { credits: coins, amountMinor: amount } : null;
  const fee = parsePercent(feePercent);
  const valid = min !== null && rate !== null && fee !== null;
  const dirty =
    min !== policy.minimumCredits ||
    rate?.credits !== policy.payoutRate.credits ||
    rate?.amountMinor !== policy.payoutRate.amountMinor ||
    fee !== (policy.feePercent ?? 0);

  // The slip previews the draft as it's typed; while a field is invalid it holds the saved value.
  const shown = valid
    ? { min, rate, fee }
    : { min: policy.minimumCredits, rate: policy.payoutRate, fee: policy.feePercent ?? 0 };
  // Mirrors payoutMinorFor in the backend: coins at the rate, rounded to the paisa.
  const gross = Math.round((shown.min * shown.rate.amountMinor) / shown.rate.credits);
  const feeMinor = feeMinorFor(gross, shown.fee);
  const net = Math.max(0, gross - feeMinor);
  const symbol = currencySymbol(policy.currency);

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    await onSave({ minimumCredits: min, payoutRate: rate, feePercent: fee });
    setSaving(false);
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h2 className="text-sm font-semibold">Withdrawal rules</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Apply to every creator the moment you save.</p>

      <div className="mt-4 grid gap-3">
        <PolicyField
          id="minimumCredits"
          label="Smallest withdrawal"
          unit="coins"
          value={minimumCredits}
          onChange={setMinimumCredits}
        />
        {/* "1200 coins = ₹50": a ratio, because bulk rates aren't whole paise per coin. What users
         * pay for coins is set separately, on the Pricing page. */}
        <div className="grid gap-1">
          <span id="payout-rate-label" className="text-sm">
            Creators get
          </span>
          <div className="flex items-center gap-2" role="group" aria-labelledby="payout-rate-label">
            <div className="relative w-28">
              <Input
                id="payoutRateCoins"
                aria-label="Coins withdrawn"
                inputMode="numeric"
                value={rateCoins}
                aria-invalid={coins === null || coins < 1}
                onChange={(e) => setRateCoins(e.target.value.replace(/\D/g, ""))}
                className="pr-12 text-right font-mono"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                coins
              </span>
            </div>
            <span className="text-sm text-muted-foreground">=</span>
            <div className="relative flex-1">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center font-mono text-sm text-muted-foreground">
                {currencySymbol(policy.currency)}
              </span>
              <Input
                id="payoutRateRupees"
                aria-label="Rupees paid for them"
                inputMode="decimal"
                value={rateRupees}
                aria-invalid={amount === null}
                onChange={(e) => setRateRupees(e.target.value.replace(/[^\d.]/g, ""))}
                className="pl-7 text-right font-mono"
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {rate
              ? `₹${(rate.amountMinor / rate.credits / 100).toLocaleString("en-IN", { maximumFractionDigits: 4 })} a coin. What users pay is set on Pricing.`
              : "Coins, and the rupees paid for them, like 1200 = 50"}
          </p>
        </div>
        <PolicyField
          id="feePercent"
          label="Fee per withdrawal"
          unit="%"
          value={feePercent}
          onChange={setFeePercent}
          parse={parsePercent}
          hint={fee !== null ? "Of each withdrawal's value" : "0 to 100, like 2 or 2.5"}
        />
      </div>

      {/* A payout slip for the smallest allowed withdrawal: the one number an operator actually
       * wants to sanity-check before saving is what a creator walks away with. */}
      <div className="relative mt-5 rounded-lg bg-muted/70 px-4 pt-3 pb-4 text-sm">
        <p className="text-xs text-muted-foreground">A creator withdrawing the minimum</p>
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1 font-mono tabular-nums">
          <dt className="font-sans text-muted-foreground">
            {shown.min.toLocaleString("en-IN")} coins
          </dt>
          <dd className="text-right">{formatMinor(gross, policy.currency)}</dd>
          <dt className="font-sans text-muted-foreground">Fee ({shown.fee}%)</dt>
          <dd className="text-right">− {formatMinor(feeMinor, policy.currency)}</dd>
        </dl>
        <div className="relative -mx-4 my-3 border-t border-dashed border-border" aria-hidden>
          <span className="absolute -top-2 -left-2 size-4 rounded-full bg-card" />
          <span className="absolute -top-2 -right-2 size-4 rounded-full bg-card" />
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-medium">Receives</span>
          <span className="font-heading text-2xl font-semibold tracking-tight" aria-live="polite">
            {symbol}
            <NumberTicker value={net / 100} decimalPlaces={net % 100 ? 2 : 0} className="tracking-tight text-current" />
          </span>
        </div>
        {net === 0 && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-foreground">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-primary" />
            The fee cancels out the whole minimum, so a creator would receive nothing.
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {dirty && (
          <Button size="sm" variant="ghost" onClick={reset} disabled={saving}>
            Discard
          </Button>
        )}
        <Button size="sm" disabled={!dirty || !valid || saving} onClick={save}>
          {saving ? "Saving…" : "Save rules"}
        </Button>
      </div>
    </section>
  );
}

type WithdrawalsPage = { withdrawals: WithdrawalRequest[]; nextCursor: Cursor };
const SETTINGS_KEY = cacheKey("payouts", "settings");
const POLICY_KEY = cacheKey("payouts", "policy");
const listKey = (status: Filter) => cacheKey("payouts", "list", status);

function Payouts() {
  const [initial] = useState(() => cacheGet<WithdrawalsPage>(listKey("pending")));
  const [settings, setSettings] = useState<PayoutSettings | null>(() => cacheGet<PayoutSettings>(SETTINGS_KEY) ?? null);
  const [policy, setPolicy] = useState<PayoutPolicy | null>(() => cacheGet<PayoutPolicy>(POLICY_KEY) ?? null);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>(initial?.withdrawals ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [status, setStatus] = useState<Filter>("pending");
  const [loading, setLoading] = useState(!initial);
  const [loadingMore, setLoadingMore] = useState(false);

  const [sendTarget, setSendTarget] = useState<WithdrawalRequest | null>(null);
  const [rejectTarget, setRejectTarget] = useState<WithdrawalRequest | null>(null);
  const [reason, setReason] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    const res = await api.payoutSettings();
    if (res.ok && res.data) {
      setSettings(res.data);
      cacheSet(SETTINGS_KEY, res.data);
    }
    else toast.error(res.error ?? "Failed to load payout settings");
  }, []);

  const loadPolicy = useCallback(async () => {
    const res = await api.payoutPolicy();
    if (res.ok && res.data) {
      setPolicy(res.data);
      cacheSet(POLICY_KEY, res.data);
    }
    else toast.error(res.error ?? "Failed to load withdrawal policy");
  }, []);

  const loadWithdrawals = useCallback(async () => {
    const res = await api.withdrawals({ status: status === "all" ? undefined : status, limit: 20 });
    if (res.ok && res.data) {
      setWithdrawals(res.data.withdrawals);
      setNextCursor(res.data.nextCursor);
      cacheSet(listKey(status), res.data);
    } else {
      toast.error(res.error ?? "Failed to load withdrawals");
    }
    setLoading(false);
  }, [status]);

  // Provider and rules load once; switching the status tab only re-fetches the list.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSettings();
    loadPolicy();
  }, [loadSettings, loadPolicy]);

  useEffect(() => {
    const hit = cacheGet<WithdrawalsPage>(listKey(status));
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWithdrawals(hit.withdrawals);
      setNextCursor(hit.nextCursor);
    }
    setLoading(true);
    loadWithdrawals();
  }, [loadWithdrawals, status]);

  const refresh = () => {
    setLoading(true);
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
      toast.success("Rules saved");
      setPolicy(res.data);
    } else {
      toast.error(res.error ?? "Failed to save rules");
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

  // Totals cover the rows loaded so far — with another page behind the cursor the count says so
  // rather than pretending to be the whole queue.
  // Skeletons only when there's nothing to show yet; a re-fetch keeps the current rows up.
  const skeleton = loading && withdrawals.length === 0;
  const waiting = withdrawals.filter((w) => w.status === "pending");
  const waitingMinor = waiting.reduce((sum, w) => sum + w.amountMinor, 0);
  const waitingCurrency = waiting[0]?.currency ?? policy?.currency ?? "INR";
  const filterLabel = FILTERS.find((f) => f.value === status)?.label.toLowerCase();

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Payouts</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Review what creators have asked to withdraw and send them their money.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
            <RotateCw className={cn(loading && "animate-spin")} />
            Refresh
          </Button>
        </header>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <section aria-label="Withdrawal requests" className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <StatusTabs id="payout-filter" label="Filter by status" value={status} onChange={setStatus} options={FILTERS} />
              {status === "pending" && waiting.length > 0 && (
                <p className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {waiting.length}
                    {nextCursor ? "+" : ""} waiting
                  </span>
                  , {formatMinor(waitingMinor, waitingCurrency)}
                  {nextCursor ? " or more" : ""} to pay out
                </p>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Creator</TableHead>
                    <TableHead>Requested</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="pl-6">Status</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {skeleton &&
                    Array.from({ length: 4 }, (_, i) => (
                      <TableRow key={i} className="hover:bg-transparent">
                        <TableCell className="pl-4">
                          <Skeleton className="h-4 w-24" />
                          <Skeleton className="mt-1.5 h-3 w-32" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-3 w-16" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="ml-auto h-4 w-16" />
                          <Skeleton className="mt-1.5 ml-auto h-3 w-12" />
                        </TableCell>
                        <TableCell>
                          <Skeleton className="h-5 w-16 rounded-full" />
                        </TableCell>
                        <TableCell className="pr-4">
                          <Skeleton className="ml-auto h-7 w-32 rounded-full" />
                        </TableCell>
                      </TableRow>
                    ))}

                  {!loading && withdrawals.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={5} className="p-0">
                        <Empty className="py-14">
                          <EmptyHeader>
                            <EmptyMedia variant="icon">
                              {status === "pending" ? <Check /> : <Banknote />}
                            </EmptyMedia>
                            <EmptyTitle>
                              {status === "pending" ? "Nothing waiting to be paid" : `No ${filterLabel} requests`}
                            </EmptyTitle>
                            <EmptyDescription>
                              {status === "pending"
                                ? "New withdrawal requests from creators show up here."
                                : status === "all"
                                  ? "No creator has asked to withdraw yet."
                                  : "Try another status, or look at every request."}
                            </EmptyDescription>
                          </EmptyHeader>
                          {status !== "all" && (
                            <EmptyContent>
                              <Button size="sm" variant="outline" onClick={() => setStatus("all")}>
                                Show all requests
                              </Button>
                            </EmptyContent>
                          )}
                        </Empty>
                      </TableCell>
                    </TableRow>
                  )}

                  {!skeleton &&
                    withdrawals.map((w) => (
                      <TableRow key={w.id} className="animate-in fade-in duration-300">
                        <TableCell className="py-3 pl-4">
                          <p className="font-mono text-xs">{shortenId(w.userId)}</p>
                          <p className="mt-0.5 max-w-56 truncate text-xs text-muted-foreground" title={w.payoutMethodLabel}>
                            {w.payoutMethodLabel}
                          </p>
                        </TableCell>
                        <TableCell
                          className="text-xs whitespace-nowrap text-muted-foreground"
                          title={new Date(w.requestedAt).toLocaleString()}
                        >
                          {relativeTime(w.requestedAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <p className="font-mono text-sm font-medium">{formatMinor(w.amountMinor, w.currency)}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{w.credits.toLocaleString("en-IN")} coins</p>
                        </TableCell>
                        <TableCell className="pl-6">
                          <Badge variant={STATUS_BADGE[w.status]}>{STATUS_LABEL[w.status]}</Badge>
                          {(w.status === "rejected" || w.status === "failed") && w.rejectionReason && (
                            <p className="mt-1 max-w-48 truncate text-xs text-muted-foreground" title={w.rejectionReason}>
                              {w.rejectionReason}
                            </p>
                          )}
                          {w.status === "paid" && w.settledAt && (
                            <p className="mt-1 text-xs text-muted-foreground">Paid {relativeTime(w.settledAt)}</p>
                          )}
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          <div className="flex justify-end gap-2">
                            {w.status === "pending" && (
                              <>
                                <Button size="sm" variant="ghost" disabled={busyId === w.id} onClick={() => setRejectTarget(w)}>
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
                                <Check />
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
          </section>

          <aside className="grid gap-4 xl:sticky xl:top-0">
            <ProviderCard settings={settings} onSwitch={switchProvider} />
            <PolicyCard policy={policy} onSave={savePolicy} />
          </aside>
        </div>

        <Dialog open={!!sendTarget} onOpenChange={(open) => !open && setSendTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                Send {sendTarget ? formatMinor(sendTarget.amountMinor, sendTarget.currency) : ""}?
              </DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              {sendTarget?.provider === "razorpayx"
                ? `Pays ${sendTarget?.credits.toLocaleString("en-IN")} coins' worth through RazorpayX to ${sendTarget?.payoutMethodLabel}. This moves real money.`
                : `Marks this request in progress. You'll transfer the money to ${sendTarget?.payoutMethodLabel} yourself and mark it paid once it's done.`}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSendTarget(null)} disabled={busyId === sendTarget?.id}>
                Cancel
              </Button>
              <Button disabled={busyId === sendTarget?.id} onClick={confirmSend}>
                <Send />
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
              <DialogTitle>Reject {rejectTarget?.credits.toLocaleString("en-IN")} coins?</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">The held coins go back to the creator&apos;s balance.</p>
            <Label htmlFor="reject-reason" className="sr-only">
              Reason
            </Label>
            <Textarea
              id="reject-reason"
              placeholder="Tell the creator why (they'll see this)"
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
    </MotionConfig>
  );
}

export default function PayoutsPage() {
  return <Payouts />;
}
