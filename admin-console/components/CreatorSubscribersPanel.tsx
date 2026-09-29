"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Coins, Trophy, Users } from "lucide-react";
import { toast } from "sonner";
import { LeaderboardCaption, SpendBar, rankClass } from "./SpendSignal";
import { Button } from "./ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Skeleton } from "./ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./ui/table";
import { cn } from "@/lib/utils";
import { api } from "../lib/api";
import type { Cursor, SubscriberRow, SubscriberSort, TopSpender } from "../lib/types";

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

// Same four streams, same color assignment the Dashboard's "Earnings by day" chart already
// uses (calls → chart-1, chat → chart-2, content → chart-3, subscriptions → chart-4) — an
// admin who has seen the dashboard should recognize the mapping here without re-learning it.
const BREAKDOWN_SEGMENTS: { key: keyof SubscriberRow["spendBreakdown"]; label: string; color: string }[] = [
  { key: "calls", label: "calls", color: "var(--chart-1)" },
  { key: "chat", label: "chat", color: "var(--chart-2)" },
  { key: "content", label: "content", color: "var(--chart-3)" },
  { key: "subscriptions", label: "subs", color: "var(--chart-4)" },
];

function BreakdownBar({ breakdown, total }: { breakdown: SubscriberRow["spendBreakdown"]; total: number }) {
  return (
    <div className="space-y-2">
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
        {BREAKDOWN_SEGMENTS.map((seg) => {
          const value = breakdown[seg.key];
          const pct = total > 0 ? (value / total) * 100 : 0;
          if (pct <= 0) return null;
          return (
            <div key={seg.key} style={{ width: `${pct}%`, background: seg.color }} className="h-full" />
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {BREAKDOWN_SEGMENTS.map((seg) => (
          <div key={seg.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="inline-block size-1.5 rounded-full" style={{ background: seg.color }} />
            {seg.label}
            <span className="font-mono tabular-nums text-foreground">
              {breakdown[seg.key].toLocaleString("en-IN")}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TopSpendersSpotlight({ topSpenders }: { topSpenders: TopSpender[] }) {
  if (topSpenders.length === 0) {
    return (
      <Empty className="border py-8">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Trophy />
          </EmptyMedia>
          <EmptyTitle>No spend recorded yet</EmptyTitle>
          <EmptyDescription>Top spenders will appear here once a subscriber pays.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col divide-y divide-border rounded-lg border border-border sm:flex-row sm:divide-x sm:divide-y-0">
      {topSpenders.map((t, i) => (
        <div key={t.user.id} className="flex flex-1 items-center gap-3 px-4 py-3">
          <span
            className={cn(
              "font-heading tabular-nums",
              i === 0 ? "text-3xl font-semibold text-ring" : "text-2xl font-semibold text-muted-foreground",
            )}
          >
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{t.user.name ?? "Unknown"}</div>
            <div className="flex items-center gap-1 font-mono text-sm tabular-nums">
              <Coins className="size-3.5 text-ring" />
              {t.totalSpentCredits.toLocaleString("en-IN")}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * A creator's subscribers, with lifetime spend and resubscribe count per subscriber — the
 * same data the creator sees about themselves on `GET /api/provider/me/subscribers`, just
 * fetched with the creator id coming from this page instead of the caller's own token. See
 * `subscriptionService.listSubscribers` for how `timesSubscribed` and `totalSpentCredits`
 * are computed (every wallet debit that references this creator's records for this user).
 */
export function CreatorSubscribersPanel({ creatorId }: { creatorId: string }) {
  const [subscribers, setSubscribers] = useState<SubscriberRow[]>([]);
  const [topSpenders, setTopSpenders] = useState<TopSpender[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [sort, setSort] = useState<SubscriberSort>("recent");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api.adminCreatorSubscribers(creatorId, { limit: 50, sort });
    if (res.ok && res.data) {
      setSubscribers(res.data.subscribers);
      setNextCursor(res.data.nextCursor);
      setTopSpenders(res.data.topSpenders);
    } else {
      toast.error(res.error ?? "Failed to load subscribers");
    }
    setLoading(false);
  }, [creatorId, sort]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setExpanded(null);
    load();
  }, [load]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminCreatorSubscribers(creatorId, { limit: 50, sort, cursor: nextCursor });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setSubscribers((prev) => [...prev, ...res.data!.subscribers]);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load more subscribers");
    }
  };

  const leaderboard = sort === "spend";
  const maxSpend = useMemo(
    () => subscribers.reduce((m, s) => Math.max(m, s.totalSpentCredits), 0),
    [subscribers],
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <p className="text-sm text-muted-foreground">Top spenders, all time</p>
        <TopSpendersSpotlight topSpenders={topSpenders} />
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {(["recent", "spend"] as const).map((s) => (
          <Button
            key={s}
            variant={sort === s ? "default" : "outline"}
            size="sm"
            onClick={() => setSort(s)}
          >
            {s === "recent" ? "Recent" : "Top spenders"}
          </Button>
        ))}
      </div>

      {leaderboard && <LeaderboardCaption count={subscribers.length} label="lifetime spend" />}

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              {leaderboard && <TableHead className="w-10">#</TableHead>}
              <TableHead>Subscriber</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Since</TableHead>
              <TableHead className="text-right">Times subscribed</TableHead>
              <TableHead className="text-right">Lifetime spend</TableHead>
              <TableHead className="w-8" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {subscribers.length === 0 && (
              <TableRow>
                <TableCell colSpan={leaderboard ? 7 : 6} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Users />
                      </EmptyMedia>
                      <EmptyTitle>No subscribers yet</EmptyTitle>
                      <EmptyDescription>
                        They&apos;ll show up here as soon as someone subscribes.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {subscribers.map((s, i) => {
              const isOpen = expanded === s.subscriptionId;
              return (
                <Fragment key={s.subscriptionId}>
                  <TableRow
                    aria-expanded={isOpen}
                    className="cursor-pointer animate-in fade-in slide-in-from-bottom-1 duration-300"
                    onClick={() => setExpanded(isOpen ? null : s.subscriptionId)}
                  >
                    {leaderboard && <TableCell className={rankClass(i + 1)}>{i + 1}</TableCell>}
                    <TableCell className="font-medium">{s.user.name ?? "Unknown"}</TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "text-xs",
                          s.status === "active" ? "text-success" : "text-muted-foreground",
                        )}
                      >
                        {s.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs text-muted-foreground">
                      {dateLabel(s.startedAt)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-sm tabular-nums">
                      {s.timesSubscribed}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="font-mono text-sm font-medium tabular-nums">
                        {s.totalSpentCredits.toLocaleString("en-IN")}
                      </div>
                      <SpendBar value={s.totalSpentCredits} max={maxSpend} className="ml-auto mt-1" />
                    </TableCell>
                    <TableCell>
                      <ChevronDown
                        className={cn("size-4 text-muted-foreground transition-transform", isOpen && "rotate-180")}
                      />
                    </TableCell>
                  </TableRow>
                  {isOpen && (
                    <TableRow className="bg-muted/30 hover:bg-muted/30">
                      <TableCell colSpan={leaderboard ? 7 : 6} className="py-3">
                        <BreakdownBar breakdown={s.spendBreakdown} total={s.totalSpentCredits} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {!leaderboard && nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
