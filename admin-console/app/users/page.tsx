"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RotateCw, UserRound } from "lucide-react";
import { toast } from "sonner";
import { CreatorAvatar } from "../../components/CreatorAvatar";
import { FilterPopover } from "../../components/FilterPopover";
import { RangeSlider } from "../../components/RangeSlider";
import { Segmented } from "../../components/Segmented";
import { LeaderboardCaption, SpendBar, rankClass } from "../../components/SpendSignal";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import type { AdminUser, Cursor, UserSort } from "../../lib/types";

const SORT_OPTIONS: { value: UserSort; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "spend", label: "Top spenders" },
];

// A generous ceiling for lifetime spend — real accounts sit well under this. The upper
// thumb at this value means "no cap", same open-ended convention as the Creators price filter.
const SPEND_DOMAIN_MAX = 5000;

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

function UsersList() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [sort, setSort] = useState<UserSort>("recent");
  const [loading, setLoading] = useState(true);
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
      setAppliedSpendRange(spendRange);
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setPaged(false);
    loadFirstPage();
  }, [loadFirstPage]);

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

  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Users</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Everyone on the platform who isn&apos;t a creator — wallet balance and lifetime spend
          across every stream. Nothing here is moderated; there&apos;s no suspend for a plain
          account today.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={sort} onChange={setSort} options={SORT_OPTIONS} />

        <Input
          placeholder="Search by name or phone…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-56"
        />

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

        <Button size="icon-sm" variant="ghost" onClick={loadFirstPage} aria-label="Refresh" className="ml-auto">
          <RotateCw />
        </Button>
      </div>

      {sort === "spend" && !loading && (
        <LeaderboardCaption count={users.length} label="lifetime spend" />
      )}

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              {sort === "spend" && <TableHead className="w-10">#</TableHead>}
              <TableHead>User</TableHead>
              <TableHead className="text-right">Wallet</TableHead>
              <TableHead className="text-right">Lifetime spend</TableHead>
              <TableHead className="text-right">Joined</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && users.length === 0 && (
              <TableRow>
                <TableCell colSpan={sort === "spend" ? 5 : 4} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <UserRound />
                      </EmptyMedia>
                      <EmptyTitle>No users found</EmptyTitle>
                      <EmptyDescription>
                        {appliedQ ? "Try a different name or phone number." : "Nobody has signed up yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {users.map((u, i) => (
              <TableRow key={u.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                {sort === "spend" && (
                  <TableCell className={rankClass(i + 1)}>{i + 1}</TableCell>
                )}
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <CreatorAvatar profilePhotoId={u.profilePhotoId} label={u.name} size="sm" />
                    <div>
                      <div className="font-medium">{u.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">{u.phone ?? "—"}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right font-mono text-sm tabular-nums text-muted-foreground">
                  {u.walletBalance.toLocaleString()}
                </TableCell>
                <TableCell className="text-right">
                  <div className="font-mono text-sm font-medium tabular-nums">
                    {u.totalSpentCredits.toLocaleString()}
                  </div>
                  <SpendBar value={u.totalSpentCredits} max={maxSpend} className="ml-auto mt-1" />
                </TableCell>
                <TableCell className="text-right font-mono text-xs text-muted-foreground">
                  {dateLabel(u.createdAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {sort === "recent" && nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}

export default function UsersPage() {
  return <UsersList />;
}
