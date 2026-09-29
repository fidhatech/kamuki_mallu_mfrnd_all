"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { MotionConfig } from "motion/react";
import { RotateCw, UserRound } from "lucide-react";
import { toast } from "sonner";
import { CreatorAvatar } from "../../components/CreatorAvatar";
import { FilterPopover } from "../../components/FilterPopover";
import { RangeSlider } from "../../components/RangeSlider";
import { Podium } from "../../components/Podium";
import { SearchInput } from "../../components/SearchInput";
import { StatusTabs } from "../../components/StatusTabs";
import { LeaderboardCaption, SpendBar, rankClass } from "../../components/SpendSignal";
import { Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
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
import { cn } from "../../lib/utils";
import type { AdminUser, Cursor, UserSort } from "../../lib/types";

const SORT_OPTIONS: { value: UserSort; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "spend", label: "Top spenders" },
];

// A generous ceiling for lifetime spend — real accounts sit well under this. The upper
// thumb at this value means "no cap", same open-ended convention as the Creators price filter.
const SPEND_DOMAIN_MAX = 5000;

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { year: "numeric", month: "short", day: "numeric" });

type UsersPage = { users: AdminUser[]; nextCursor: Cursor };
const keyFor = (sort: UserSort, q: string, range: [number, number]) => cacheKey("users", sort, q, range);

function UsersList() {
  const [initial] = useState(() => cacheGet<UsersPage>(keyFor("recent", "", [0, SPEND_DOMAIN_MAX])));
  const [users, setUsers] = useState<AdminUser[]>(initial?.users ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [sort, setSort] = useState<UserSort>("recent");
  const [loading, setLoading] = useState(!initial);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paged, setPaged] = useState(false);
  const [q, setQ] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [spendRange, setSpendRange] = useState<[number, number]>([0, SPEND_DOMAIN_MAX]);
  const [appliedSpendRange, setAppliedSpendRange] = useState<[number, number]>([0, SPEND_DOMAIN_MAX]);
  const spendActive = spendRange[0] > 0 || spendRange[1] < SPEND_DOMAIN_MAX;

  useEffect(() => {
    const t = setTimeout(() => {
      setAppliedQ(q);
      // Keep the same array when the values haven't moved — a fresh [0, max] every debounce
      // changed loadFirstPage's identity and fired a second, identical fetch on every visit.
      setAppliedSpendRange((prev) => (prev[0] === spendRange[0] && prev[1] === spendRange[1] ? prev : spendRange));
    }, 300);
    return () => clearTimeout(t);
  }, [q, spendRange]);

  // A spend range only means something against the top-spenders ranking (spend is computed
  // from the wallet ledger, not a field the plain "recent" list can filter on) — narrowing
  // the range is itself the signal to switch modes, so the toggle and the filter never
  // silently disagree about what's on screen.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (spendActive) setSort("spend");
  }, [spendActive]);

  // Only meaningful once the operator has actually narrowed it — an untouched [0, max] range
  // is "no filter", not "filter to zero". Takes `sort`/`range` as arguments (rather than
  // closing over state) so callers can list exactly what they depend on.
  const spendRangeFor = (currentSort: UserSort, range: [number, number]) =>
    currentSort === "spend" && (range[0] > 0 || range[1] < SPEND_DOMAIN_MAX)
      ? {
          minSpend: range[0] > 0 ? range[0] : undefined,
          maxSpend: range[1] < SPEND_DOMAIN_MAX ? range[1] : undefined,
        }
      : {};

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminUsers({
      limit: 50,
      sort,
      q: appliedQ || undefined,
      ...spendRangeFor(sort, appliedSpendRange),
    });
    if (res.ok && res.data) {
      setUsers(res.data.users);
      setNextCursor(res.data.nextCursor);
      cacheSet(keyFor(sort, appliedQ, appliedSpendRange), res.data);
    } else {
      toast.error(res.error ?? "Failed to load users");
    }
    setLoading(false);
  }, [sort, appliedQ, appliedSpendRange]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminUsers({
      limit: 50,
      sort,
      cursor: nextCursor,
      q: appliedQ || undefined,
      ...spendRangeFor(sort, appliedSpendRange),
    });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setUsers((prev) => [...prev, ...res.data!.users]);
      setNextCursor(res.data.nextCursor);
      setPaged(true);
    } else {
      toast.error(res.error ?? "Failed to load more users");
    }
  };

  useEffect(() => {
    // Show what this exact query returned last time, if anything, while it re-fetches.
    const hit = cacheGet<UsersPage>(keyFor(sort, appliedQ, appliedSpendRange));
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUsers(hit.users);
      setNextCursor(hit.nextCursor);
    }
    setLoading(true);
    setPaged(false);
    loadFirstPage();
  }, [loadFirstPage, sort, appliedQ, appliedSpendRange]);

  useEffect(() => {
    // Same 8s ledger poll the Creators list uses — a plain user's balance and spend move in
    // real time too. Stops once the operator has paged past the first page, same reasoning.
    const t = setInterval(() => {
      if (!paged) loadFirstPage();
    }, 8000);
    return () => clearInterval(t);
  }, [loadFirstPage, paged]);

  const maxSpend = useMemo(
    () => users.reduce((m, u) => Math.max(m, u.totalSpentCredits), 0),
    [users],
  );

  const refresh = () => {
    setLoading(true);
    loadFirstPage();
  };

  // Skeletons only when there's nothing to show yet; a re-fetch keeps the current rows up.
  const skeleton = loading && users.length === 0;
  const ranking = sort === "spend";
  // In ranking mode the top three sit on the podium; the table carries on from fourth.
  const podium = ranking ? users.slice(0, 3) : [];
  const rows = ranking ? users.slice(3) : users;
  const rankOffset = ranking ? 3 : 0;
  const filtered = !!appliedQ || spendActive;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Users</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Everyone on the platform who isn&apos;t a creator, with what&apos;s in their wallet and
              what they&apos;ve spent across calls, chat, content and subscriptions.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
            <RotateCw className={cn(loading && "animate-spin")} />
            Refresh
          </Button>
        </header>

        <div className="flex flex-wrap items-center gap-3">
          <StatusTabs id="users-sort" label="Order users by" value={sort} onChange={setSort} options={SORT_OPTIONS} />
          <SearchInput id="users-search" value={q} onChange={setQ} placeholder="Search by name or phone" className="w-full sm:w-64" />
          <FilterPopover activeCount={spendActive ? 1 : 0}>
            <RangeSlider
              label="Lifetime spend, in coins"
              min={0}
              max={SPEND_DOMAIN_MAX}
              step={10}
              value={spendRange}
              onChange={setSpendRange}
            />
          </FilterPopover>
        </div>

        {ranking && !skeleton && users.length > 0 && (
          <div className="space-y-3">
            <LeaderboardCaption count={users.length} label="lifetime spend" />
            <Podium
              unit="coins spent"
              entries={podium.map((u) => ({
                id: u.id,
                name: u.name,
                detail: u.phone,
                photoId: u.profilePhotoId,
                value: u.totalSpentCredits,
              }))}
            />
          </div>
        )}

        {(skeleton || rows.length > 0 || users.length === 0) && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {ranking && <TableHead className="w-12 pl-4">Rank</TableHead>}
                  <TableHead className={cn(!ranking && "pl-4")}>User</TableHead>
                  <TableHead className="text-right">In wallet</TableHead>
                  <TableHead className="text-right">Spent, lifetime</TableHead>
                  <TableHead className="pr-4 text-right">Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {skeleton &&
                  Array.from({ length: 6 }, (_, i) => (
                    <TableRow key={i} className="hover:bg-transparent">
                      {ranking && (
                        <TableCell className="pl-4">
                          <Skeleton className="h-4 w-5" />
                        </TableCell>
                      )}
                      <TableCell className={cn(!ranking && "pl-4")}>
                        <div className="flex items-center gap-2.5">
                          <Skeleton className="size-6 rounded-full" />
                          <div className="space-y-1.5">
                            <Skeleton className="h-4 w-28" />
                            <Skeleton className="h-3 w-24" />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Skeleton className="ml-auto h-4 w-12" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="ml-auto h-4 w-16" />
                      </TableCell>
                      <TableCell className="pr-4">
                        <Skeleton className="ml-auto h-3 w-20" />
                      </TableCell>
                    </TableRow>
                  ))}

                {!loading && users.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={ranking ? 5 : 4} className="p-0">
                      <Empty className="py-14">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <UserRound />
                          </EmptyMedia>
                          <EmptyTitle>{filtered ? "No one matches" : "No users yet"}</EmptyTitle>
                          <EmptyDescription>
                            {filtered
                              ? "Try a different name or phone number, or widen the spend range."
                              : "People show up here as soon as they sign up in the app."}
                          </EmptyDescription>
                        </EmptyHeader>
                        {filtered && (
                          <EmptyContent>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setQ("");
                                setSpendRange([0, SPEND_DOMAIN_MAX]);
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
                  rows.map((u, i) => (
                    <TableRow key={u.id} className="animate-in fade-in duration-300">
                      {ranking && (
                        <TableCell className={cn("pl-4 font-mono tabular-nums", rankClass(i + 1 + rankOffset))}>
                          {i + 1 + rankOffset}
                        </TableCell>
                      )}
                      <TableCell className={cn("py-3", !ranking && "pl-4")}>
                        <div className="flex items-center gap-2.5">
                          <CreatorAvatar profilePhotoId={u.profilePhotoId} label={u.name} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{u.name}</div>
                            <div className="font-mono text-xs text-muted-foreground">{u.phone ?? "No phone"}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm text-muted-foreground tabular-nums">
                        {u.walletBalance.toLocaleString("en-IN")}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="font-mono text-sm font-medium tabular-nums">{u.totalSpentCredits.toLocaleString("en-IN")}</div>
                        <SpendBar value={u.totalSpentCredits} max={maxSpend} className="mt-1 ml-auto" />
                      </TableCell>
                      <TableCell className="pr-4 text-right text-xs text-muted-foreground" title={new Date(u.createdAt).toLocaleString()}>
                        {dateLabel(u.createdAt)}
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        )}

        {sort === "recent" && nextCursor && !skeleton && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}

export default function UsersPage() {
  return <UsersList />;
}
