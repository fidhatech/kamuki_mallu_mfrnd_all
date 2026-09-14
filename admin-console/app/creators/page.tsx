"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, MessageCircle, Phone, RotateCw, Repeat, Video, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { BulkActionBar } from "../../components/BulkActionBar";
import { CreatorAvatar } from "../../components/CreatorAvatar";
import { FilterPopover } from "../../components/FilterPopover";
import { RangeSlider } from "../../components/RangeSlider";
import { Segmented } from "../../components/Segmented";
import { LeaderboardCaption, SpendBar, rankClass } from "../../components/SpendSignal";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Field, FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { api } from "../../lib/api";
import type { AdminCreator, CreatorSort, Cursor, Pricing } from "../../lib/types";

type Filter = "all" | "live" | "suspended";

const STATUS_OPTIONS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "suspended", label: "Suspended" },
];

const SORTS: { value: CreatorSort; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "subscribers", label: "Most subscribers" },
  { value: "earnings", label: "Top earners" },
  { value: "wallet", label: "Top wallets" },
];

// One source of truth for how a rate reads — the table cell's icons and the filter's field
// picker both point at this, so "what does the phone icon mean" only has one answer.
const PRICE_FIELDS: { value: keyof Pricing; label: string; icon: LucideIcon; suffix: string }[] = [
  { value: "audioPerMinute", label: "Audio call", icon: Phone, suffix: "/min" },
  { value: "videoPerMinute", label: "Video call", icon: Video, suffix: "/min" },
  { value: "chatPerMinute", label: "Chat", icon: MessageCircle, suffix: "/min" },
  { value: "subscriptionWeekly", label: "Subscription", icon: Repeat, suffix: "/week" },
];

function PricingCell({ pricing }: { pricing: Pricing }) {
  return (
    <div className="flex items-center gap-3">
      {PRICE_FIELDS.map((f) => (
        <Tooltip key={f.value}>
          <TooltipTrigger
            render={
              <div className="flex items-center gap-1 text-muted-foreground">
                <f.icon className="size-3.5" />
                <span className="font-mono text-xs tabular-nums text-foreground">
                  {pricing[f.value]}
                </span>
              </div>
            }
          />
          <TooltipContent>
            {f.label}: {pricing[f.value]} coins{f.suffix}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

// A generous ceiling for a per-minute/per-week creator rate — real prices sit well under
// this in practice. Dragging the upper thumb here means "no cap", not "exactly 200".
const PRICE_DOMAIN_MAX = 200;

interface AppliedFilters {
  q: string;
  category: string;
  language: string;
  priceField: keyof Pricing;
  priceRange: [number, number];
}

const EMPTY_FILTERS: AppliedFilters = {
  q: "",
  category: "",
  language: "",
  priceField: "audioPerMinute",
  priceRange: [0, PRICE_DOMAIN_MAX],
};

function CreatorsList() {
  const [creators, setCreators] = useState<AdminCreator[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<CreatorSort>("recent");
  const leaderboard = sort === "earnings" || sort === "wallet";
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // Once the operator has paged past the first 50, the 8s poll stops
  // overwriting the list — otherwise it would collapse them back to page 1.
  const [paged, setPaged] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<AdminCreator | null>(null);
  const [reason, setReason] = useState("");

  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [priceField, setPriceField] = useState<keyof Pricing>("audioPerMinute");
  const [priceRange, setPriceRange] = useState<[number, number]>([0, PRICE_DOMAIN_MAX]);
  const [applied, setApplied] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const priceActive = priceRange[0] > 0 || priceRange[1] < PRICE_DOMAIN_MAX;

  // Debounce free-text filter input — a keystroke-per-request search is wasteful.
  useEffect(() => {
    const t = setTimeout(
      () => setApplied({ q, category, language, priceField, priceRange }),
      300,
    );
    return () => clearTimeout(t);
  }, [q, category, language, priceField, priceRange]);

  const stateFor = (f: Filter) =>
    f === "live" ? "approved" : f === "suspended" ? "rejected" : undefined;

  // The slider's own edges mean "no bound on this side" — only send a bound the operator
  // actually narrowed.
  const priceRangeFor = (a: AppliedFilters) =>
    a.priceRange[0] > 0 || a.priceRange[1] < PRICE_DOMAIN_MAX
      ? {
          priceField: a.priceField,
          minPrice: a.priceRange[0] > 0 ? a.priceRange[0] : undefined,
          maxPrice: a.priceRange[1] < PRICE_DOMAIN_MAX ? a.priceRange[1] : undefined,
        }
      : {};

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminCreators({
      limit: 50,
      state: stateFor(filter),
      sort,
      q: applied.q || undefined,
      category: applied.category || undefined,
      language: applied.language || undefined,
      ...priceRangeFor(applied),
    });
    if (res.ok && res.data) {
      setCreators(res.data.creators);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load creators");
    }
    setLoading(false);
  }, [filter, sort, applied]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminCreators({
      limit: 50,
      state: stateFor(filter),
      sort,
      cursor: nextCursor,
      q: applied.q || undefined,
      category: applied.category || undefined,
      language: applied.language || undefined,
      ...priceRangeFor(applied),
    });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setCreators((prev) => [...prev, ...res.data!.creators]);
      setNextCursor(res.data.nextCursor);
      setPaged(true);
    } else {
      toast.error(res.error ?? "Failed to load more creators");
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setPaged(false);
    setSelected(new Set());
    loadFirstPage();
  }, [loadFirstPage]);

  useEffect(() => {
    const t = setInterval(() => {
      if (!paged) loadFirstPage();
    }, 8000);
    return () => clearInterval(t);
  }, [loadFirstPage, paged]);

  const restore = async (c: AdminCreator) => {
    const res = await api.restoreCreator(c.userId);
    toast(
      res.ok
        ? `${c.displayName ?? c.name ?? "Creator"} restored`
        : (res.error ?? "Failed to restore"),
    );
    loadFirstPage();
  };

  const confirmSuspend = async () => {
    if (!suspendTarget || !reason.trim()) return;
    const res = await api.suspendCreator(suspendTarget.userId, reason.trim());
    toast(
      res.ok
        ? `${suspendTarget.displayName ?? suspendTarget.name ?? "Creator"} suspended`
        : (res.error ?? "Failed to suspend"),
    );
    setSuspendTarget(null);
    setReason("");
    loadFirstPage();
  };

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? new Set(creators.map((c) => c.userId)) : new Set());
  };

  const toggleOne = (userId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(userId);
    else next.delete(userId);
    setSelected(next);
  };

  const maxMetric = useMemo(() => {
    if (sort === "wallet") return creators.reduce((m, c) => Math.max(m, c.walletBalance), 0);
    if (sort === "earnings") return creators.reduce((m, c) => Math.max(m, c.earningsTotal), 0);
    return 0;
  }, [creators, sort]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={filter} onChange={setFilter} options={STATUS_OPTIONS} />

        <div className="h-5 w-px bg-border" aria-hidden />

        <Select value={sort} onValueChange={(v) => setSort(v as CreatorSort)}>
          <SelectTrigger size="sm" className="w-44">
            <ArrowUpDown className="text-muted-foreground" />
            <SelectValue>{(v: CreatorSort) => SORTS.find((s) => s.value === v)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          placeholder="Search by name…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-56"
        />

        <FilterPopover activeCount={(category ? 1 : 0) + (language ? 1 : 0) + (priceActive ? 1 : 0)}>
          <Field>
            <FieldLabel htmlFor="filter-category">Category</FieldLabel>
            <Input
              id="filter-category"
              placeholder="Any category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="filter-language">Language</FieldLabel>
            <Input
              id="filter-language"
              placeholder="Any language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="filter-price-field">Price</FieldLabel>
            <Select value={priceField} onValueChange={(v) => setPriceField(v as keyof Pricing)}>
              <SelectTrigger id="filter-price-field" size="sm" className="w-full">
                <SelectValue>{(v: keyof Pricing) => PRICE_FIELDS.find((f) => f.value === v)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PRICE_FIELDS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {f.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="mt-3">
              <RangeSlider
                label="Coins"
                min={0}
                max={PRICE_DOMAIN_MAX}
                value={priceRange}
                onChange={setPriceRange}
              />
            </div>
          </Field>
        </FilterPopover>

        <Button
          size="icon-sm"
          variant="ghost"
          onClick={loadFirstPage}
          aria-label="Refresh"
          className="ml-auto"
        >
          <RotateCw />
        </Button>
      </div>

      {leaderboard && !loading && (
        <LeaderboardCaption
          count={creators.length}
          label={sort === "earnings" ? "earnings" : "wallet balance"}
        />
      )}

      <BulkActionBar
        count={selected.size}
        onClear={() => setSelected(new Set())}
        actions={[
          {
            label: "Suspend",
            variant: "destructive",
            needsReason: true,
            onConfirm: async (reasonText) => {
              const res = await api.bulkSuspendCreators([...selected], reasonText!);
              toast(
                res.ok
                  ? `${res.data?.succeeded.length ?? 0} suspended${
                      res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                    }`
                  : (res.error ?? "Failed"),
              );
              setSelected(new Set());
              loadFirstPage();
            },
          },
          {
            label: "Restore",
            variant: "secondary",
            onConfirm: async () => {
              const res = await api.bulkRestoreCreators([...selected]);
              toast(
                res.ok
                  ? `${res.data?.succeeded.length ?? 0} restored${
                      res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                    }`
                  : (res.error ?? "Failed"),
              );
              setSelected(new Set());
              loadFirstPage();
            },
          },
        ]}
      />

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox
                  checked={creators.length > 0 && selected.size === creators.length}
                  onCheckedChange={(checked) => toggleAll(checked)}
                />
              </TableHead>
              {leaderboard && <TableHead className="w-10">#</TableHead>}
              <TableHead>Creator</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Pricing</TableHead>
              <TableHead className={leaderboard && sort === "wallet" ? "text-right" : undefined}>
                Wallet
              </TableHead>
              <TableHead className={leaderboard && sort === "earnings" ? "text-right" : undefined}>
                Earned
              </TableHead>
              <TableHead>Subs · Posts</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && creators.length === 0 && (
              <TableRow>
                <TableCell colSpan={leaderboard ? 9 : 8} className="py-10 text-center text-muted-foreground">
                  No creators.
                </TableCell>
              </TableRow>
            )}
            {creators.map((c, i) => (
              <TableRow key={c.userId} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell>
                  <Checkbox
                    checked={selected.has(c.userId)}
                    onCheckedChange={(checked) => toggleOne(c.userId, checked)}
                  />
                </TableCell>
                {leaderboard && <TableCell className={rankClass(i + 1)}>{i + 1}</TableCell>}
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <CreatorAvatar
                      profilePhotoId={c.profilePhotoId}
                      label={c.displayName ?? c.name ?? c.userId}
                      size="sm"
                    />
                    <div>
                      <Link
                        href={`/creators/${c.userId}`}
                        className="font-medium hover:underline"
                      >
                        {c.displayName ?? c.name ?? c.userId}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">{c.phone}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={c.live ? "success" : "destructive"}>
                      {c.live ? "live" : "suspended"}
                    </Badge>
                    {c.online && <Badge variant="outline">online</Badge>}
                    {c.inCall && <Badge variant="outline">in call</Badge>}
                    {c.inChat && <Badge variant="outline">in chat</Badge>}
                  </div>
                </TableCell>
                <TableCell>
                  <PricingCell pricing={c.pricing} />
                </TableCell>
                <TableCell className={leaderboard && sort === "wallet" ? "text-right" : undefined}>
                  <span className="font-mono tabular-nums">{c.walletBalance.toLocaleString()}</span>
                  {leaderboard && sort === "wallet" && (
                    <SpendBar value={c.walletBalance} max={maxMetric} className="ml-auto mt-1" />
                  )}
                </TableCell>
                <TableCell className={leaderboard && sort === "earnings" ? "text-right" : undefined}>
                  <span className="font-mono tabular-nums">{c.earningsTotal.toLocaleString()}</span>
                  {leaderboard && sort === "earnings" && (
                    <SpendBar value={c.earningsTotal} max={maxMetric} className="ml-auto mt-1" />
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {c.stats.subscriberCount} · {c.stats.contentCount}
                </TableCell>
                <TableCell className="text-right">
                  {c.live ? (
                    <Button size="sm" variant="destructive" onClick={() => setSuspendTarget(c)}>
                      Suspend
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => restore(c)}>
                      Restore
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

      <Dialog open={!!suspendTarget} onOpenChange={(open) => !open && setSuspendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Suspend {suspendTarget?.displayName ?? suspendTarget?.name ?? "creator"}
            </DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the creator will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!reason.trim()} onClick={confirmSuspend}>
              Suspend
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function CreatorsPage() {
  return <CreatorsList />;
}
