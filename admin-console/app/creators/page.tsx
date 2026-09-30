"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { MessageCircle, Phone, RotateCw, Repeat, Undo2, UserX, Users as UsersIcon, Video, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { BulkActionBar } from "../../components/BulkActionBar";
import { CreatorAvatar } from "../../components/CreatorAvatar";
import { FilterPopover } from "../../components/FilterPopover";
import { RangeSlider } from "../../components/RangeSlider";
import { Podium } from "../../components/Podium";
import { SearchInput } from "../../components/SearchInput";
import { StatusTabs } from "../../components/StatusTabs";
import { LeaderboardCaption, SpendBar, rankClass } from "../../components/SpendSignal";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Label } from "../../components/ui/label";
import { Skeleton } from "../../components/ui/skeleton";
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
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { cn } from "../../lib/utils";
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

// Written to the creator, who sees the reason. One tap each; the field stays editable.
const QUICK_REASONS = [
  "Your profile breaks the community guidelines.",
  "We've had repeated reports about your calls or chats.",
  "We need to verify your identity before you can go live again.",
];

/** What the creator is doing right now, as a live dot — green only while actually in a session. */
function Presence({ c }: { c: AdminCreator }) {
  const busy = c.inCall ? "In a call" : c.inChat ? "In a chat" : null;
  const label = busy ?? (c.online ? "Online" : "Offline");
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="relative flex size-2">
        {busy && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />}
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            busy ? "bg-success" : c.online ? "bg-success/60" : "bg-muted-foreground/40",
          )}
        />
      </span>
      {label}
    </span>
  );
}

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
                  {pricing[f.value] ?? "–"}
                </span>
              </div>
            }
          />
          <TooltipContent>
            {f.label}: {pricing[f.value] === null ? "not offered" : `${pricing[f.value]} coins${f.suffix}`}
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

type CreatorsPage = { creators: AdminCreator[]; nextCursor: Cursor };
const keyFor = (filter: Filter, sort: CreatorSort, applied: AppliedFilters) => cacheKey("creators", filter, sort, applied);

function CreatorsList() {
  const [initial] = useState(() => cacheGet<CreatorsPage>(keyFor("all", "recent", EMPTY_FILTERS)));
  const [creators, setCreators] = useState<AdminCreator[]>(initial?.creators ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<CreatorSort>("recent");
  const ranked = sort !== "recent";
  const [loading, setLoading] = useState(!initial);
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
    // Keep the same object when nothing changed — a fresh one every debounce changed
    // loadFirstPage's identity and fired a second, identical fetch on every visit.
    const t = setTimeout(() => {
      const next = { q, category, language, priceField, priceRange };
      setApplied((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }, 300);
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
      cacheSet(keyFor(filter, sort, applied), res.data);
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
    // Show what this exact query returned last time, if anything, while it re-fetches.
    const hit = cacheGet<CreatorsPage>(keyFor(filter, sort, applied));
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCreators(hit.creators);
      setNextCursor(hit.nextCursor);
    }
    setLoading(true);
    setPaged(false);
    setSelected(new Set());
    loadFirstPage();
  }, [loadFirstPage, filter, sort, applied]);

  useEffect(() => {
    const t = setInterval(() => {
      if (!paged) loadFirstPage();
    }, 8000);
    return () => clearInterval(t);
  }, [loadFirstPage, paged]);

  const restore = async (c: AdminCreator) => {
    const res = await api.restoreCreator(c.userId);
    if (res.ok) toast.success(`${c.displayName ?? c.name ?? "Creator"} restored`);
    else toast.error(res.error ?? "Failed to restore");
    loadFirstPage();
  };

  const confirmSuspend = async () => {
    if (!suspendTarget || !reason.trim()) return;
    const res = await api.suspendCreator(suspendTarget.userId, reason.trim());
    if (res.ok) toast.success(`${suspendTarget.displayName ?? suspendTarget.name ?? "Creator"} suspended`);
    else toast.error(res.error ?? "Failed to suspend");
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

  const refresh = () => {
    setLoading(true);
    loadFirstPage();
  };

  // Skeletons only when there's nothing to show yet; a re-fetch keeps the current rows up.
  const skeleton = loading && creators.length === 0;
  const nameOf = (c: AdminCreator) => c.displayName ?? c.name ?? "Unnamed creator";
  const metricOf = (c: AdminCreator) =>
    sort === "wallet" ? c.walletBalance : sort === "earnings" ? c.earningsTotal : c.stats.subscriberCount;
  const podium = ranked ? creators.slice(0, 3) : [];
  const rows = ranked ? creators.slice(3) : creators;
  const rankOffset = ranked ? 3 : 0;
  const filtered = !!(applied.q || applied.category || applied.language) || priceActive || filter !== "all";
  const cols = 8 + (ranked ? 1 : 0);

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6 pb-20">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Creators</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Everyone who sells calls, chat and content on Mallu Frnd. Creators are live from signup;
              suspend one to hide them and everything they&apos;ve posted.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
            <RotateCw className={cn(loading && "animate-spin")} />
            Refresh
          </Button>
        </header>

        <div className="flex flex-wrap items-center gap-3">
          <StatusTabs id="creators-status" label="Filter by status" value={filter} onChange={setFilter} options={STATUS_OPTIONS} />
          <StatusTabs id="creators-sort" label="Order creators by" value={sort} onChange={setSort} options={SORTS} />
          <SearchInput id="creators-search" value={q} onChange={setQ} placeholder="Search by name" className="w-full sm:w-56" />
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
                <RangeSlider label="Coins" min={0} max={PRICE_DOMAIN_MAX} value={priceRange} onChange={setPriceRange} />
              </div>
            </Field>
          </FilterPopover>
        </div>

        {ranked && !skeleton && creators.length > 0 && (
          <div className="space-y-3">
            <LeaderboardCaption
              count={creators.length}
              label={sort === "earnings" ? "earnings" : sort === "wallet" ? "wallet balance" : "subscribers"}
            />
            <Podium
              unit={sort === "subscribers" ? "subscribers" : sort === "earnings" ? "coins earned" : "coins in wallet"}
              entries={podium.map((c) => ({
                id: c.userId,
                name: nameOf(c),
                detail: c.phone,
                photoId: c.profilePhotoId,
                value: metricOf(c),
                href: `/creators/${c.userId}`,
              }))}
            />
          </div>
        )}

        {(skeleton || rows.length > 0 || creators.length === 0) && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-8 pl-4">
                    <Checkbox
                      aria-label="Select all creators"
                      checked={creators.length > 0 && selected.size === creators.length}
                      onCheckedChange={(checked) => toggleAll(checked)}
                    />
                  </TableHead>
                  {ranked && <TableHead className="w-12">Rank</TableHead>}
                  <TableHead>Creator</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Prices</TableHead>
                  <TableHead className="text-right">In wallet</TableHead>
                  <TableHead className="text-right">Earned</TableHead>
                  <TableHead className="text-right">Subscribers</TableHead>
                  <TableHead className="text-right">Posts</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {skeleton &&
                  Array.from({ length: 6 }, (_, i) => (
                    <TableRow key={i} className="hover:bg-transparent">
                      <TableCell className="pl-4">
                        <Skeleton className="size-4 rounded" />
                      </TableCell>
                      {ranked && (
                        <TableCell>
                          <Skeleton className="h-4 w-5" />
                        </TableCell>
                      )}
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Skeleton className="size-6 rounded-full" />
                          <div className="space-y-1.5">
                            <Skeleton className="h-4 w-28" />
                            <Skeleton className="h-3 w-24" />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-5 w-16 rounded-full" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-4 w-36" />
                      </TableCell>
                      {Array.from({ length: 4 }, (_, j) => (
                        <TableCell key={j}>
                          <Skeleton className="ml-auto h-4 w-12" />
                        </TableCell>
                      ))}
                      <TableCell className="pr-4">
                        <Skeleton className="ml-auto h-7 w-20 rounded-full" />
                      </TableCell>
                    </TableRow>
                  ))}

                {!loading && creators.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={cols + 1} className="p-0">
                      <Empty className="py-14">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <UsersIcon />
                          </EmptyMedia>
                          <EmptyTitle>{filtered ? "No creators match" : "No creators yet"}</EmptyTitle>
                          <EmptyDescription>
                            {filtered
                              ? "Try another status, name or filter."
                              : "Creators appear here as soon as they sign up in the app."}
                          </EmptyDescription>
                        </EmptyHeader>
                        {filtered && (
                          <EmptyContent>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setFilter("all");
                                setQ("");
                                setCategory("");
                                setLanguage("");
                                setPriceRange([0, PRICE_DOMAIN_MAX]);
                              }}
                            >
                              Clear filters
                            </Button>
                          </EmptyContent>
                        )}
                      </Empty>
                    </TableCell>
                  </TableRow>
                )}

                {!skeleton &&
                  rows.map((c, i) => (
                    <TableRow
                      key={c.userId}
                      data-state={selected.has(c.userId) ? "selected" : undefined}
                      className="animate-in fade-in duration-300"
                    >
                      <TableCell className="pl-4">
                        <Checkbox
                          aria-label={`Select ${nameOf(c)}`}
                          checked={selected.has(c.userId)}
                          onCheckedChange={(checked) => toggleOne(c.userId, checked)}
                        />
                      </TableCell>
                      {ranked && (
                        <TableCell className={cn("font-mono tabular-nums", rankClass(i + 1 + rankOffset))}>
                          {i + 1 + rankOffset}
                        </TableCell>
                      )}
                      <TableCell className="py-3">
                        <div className="flex items-center gap-2.5">
                          <CreatorAvatar profilePhotoId={c.profilePhotoId} label={nameOf(c)} size="sm" />
                          <div className="min-w-0">
                            <Link href={`/creators/${c.userId}`} className="block truncate font-medium hover:underline">
                              {nameOf(c)}
                            </Link>
                            <div className="font-mono text-xs text-muted-foreground">{c.phone}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={c.live ? "success" : "destructive"}>{c.live ? "Live" : "Suspended"}</Badge>
                        <div className="mt-1">
                          <Presence c={c} />
                        </div>
                      </TableCell>
                      <TableCell>
                        <PricingCell pricing={c.pricing} />
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="font-mono text-sm tabular-nums">{c.walletBalance.toLocaleString("en-IN")}</span>
                        {sort === "wallet" && <SpendBar value={c.walletBalance} max={maxMetric} className="mt-1 ml-auto" />}
                      </TableCell>
                      <TableCell className="text-right">
                        <span className="font-mono text-sm tabular-nums">{c.earningsTotal.toLocaleString("en-IN")}</span>
                        {sort === "earnings" && <SpendBar value={c.earningsTotal} max={maxMetric} className="mt-1 ml-auto" />}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm tabular-nums">
                        {c.stats.subscriberCount.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground tabular-nums">
                        {c.stats.contentCount.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {c.live ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setSuspendTarget(c)}
                          >
                            <UserX />
                            Suspend
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => restore(c)}>
                            <Undo2 />
                            Restore
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        )}

        {nextCursor && !skeleton && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}

        <AnimatePresence>
          {selected.size > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-xl shadow-lg"
            >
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
                      if (res.ok) {
                        toast.success(
                          `${res.data?.succeeded.length ?? 0} suspended${
                            res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                          }`,
                        );
                      } else toast.error(res.error ?? "Failed");
                      setSelected(new Set());
                      loadFirstPage();
                    },
                  },
                  {
                    label: "Restore",
                    variant: "secondary",
                    onConfirm: async () => {
                      const res = await api.bulkRestoreCreators([...selected]);
                      if (res.ok) {
                        toast.success(
                          `${res.data?.succeeded.length ?? 0} restored${
                            res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                          }`,
                        );
                      } else toast.error(res.error ?? "Failed");
                      setSelected(new Set());
                      loadFirstPage();
                    },
                  },
                ]}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <Dialog
          open={!!suspendTarget}
          onOpenChange={(open) => {
            if (!open) {
              setSuspendTarget(null);
              setReason("");
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Suspend {suspendTarget ? nameOf(suspendTarget) : "creator"}?</DialogTitle>
              <DialogDescription>
                They disappear from the app along with their posts and photos, and can&apos;t take calls or
                chats. You can restore them later.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
              {QUICK_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  aria-pressed={reason === r}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    reason === r ? "border-primary bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Label htmlFor="suspend-reason" className="sr-only">
              Reason
            </Label>
            <Textarea
              id="suspend-reason"
              placeholder="Tell the creator why (they'll see this)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setSuspendTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!reason.trim()} onClick={confirmSuspend}>
                <UserX />
                Suspend
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}

export default function CreatorsPage() {
  return <CreatorsList />;
}
