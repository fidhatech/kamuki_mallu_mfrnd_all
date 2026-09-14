"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AuthedShell } from "../components/AuthedShell";
import { AnimatedList } from "../components/ui/animated-list";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { NumberTicker } from "../components/ui/number-ticker";
import { Skeleton } from "../components/ui/skeleton";
import { api } from "../lib/api";
import type { AnalyticsResponse, AuditLogRow, PlatformStats } from "../lib/types";

interface Row {
  label: string;
  read: (s: PlatformStats) => number;
  /** Reuses this console's one reserved-red rule: a moderation count that isn't zero
   *  is worth flagging the same way a suspended badge is, not a neutral figure. */
  flagIfPositive?: boolean;
}

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Population",
    rows: [
      { label: "Users", read: (s) => s.users },
      { label: "Creators", read: (s) => s.creators },
      { label: "Live", read: (s) => s.liveCreators },
      { label: "Suspended", read: (s) => s.suspendedCreators, flagIfPositive: true },
    ],
  },
  {
    title: "Content & activity",
    rows: [
      { label: "Posts", read: (s) => s.content.total },
      { label: "Taken down", read: (s) => s.content.takenDown, flagIfPositive: true },
      { label: "Active subscriptions", read: (s) => s.activeSubscriptions },
      { label: "Calls", read: (s) => s.calls },
      { label: "Chat sessions", read: (s) => s.chatSessions },
    ],
  },
  {
    title: "Revenue",
    rows: [
      { label: "Credits in circulation", read: (s) => s.creditsInCirculation },
      { label: "Earned · calls", read: (s) => s.creatorEarnings.calls },
      { label: "Earned · chat", read: (s) => s.creatorEarnings.chat },
      { label: "Earned · content", read: (s) => s.creatorEarnings.content },
      { label: "Earned · subscriptions", read: (s) => s.creatorEarnings.subscriptions },
    ],
  },
];

const dayLabel = (isoDate: string) => isoDate.slice(5); // "MM-DD"

const tooltipStyle = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-md)",
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  boxShadow: "none",
};

const axisTick = { fontSize: 11, fontFamily: "var(--font-mono)", fill: "var(--muted-foreground)" };

function LedgerGroup({ title, rows, stats }: { title: string; rows: Row[]; stats: PlatformStats | null }) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y divide-border/70">
        {rows.map((row) => {
          const value = stats ? row.read(stats) : null;
          const flagged = row.flagIfPositive && value !== null && value > 0;
          return (
            <div key={row.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
              <span className="text-sm text-foreground">{row.label}</span>
              <span
                className={`font-mono text-sm tabular-nums ${flagged ? "font-semibold text-destructive" : "text-muted-foreground"}`}
              >
                {value !== null ? value.toLocaleString() : "···"}
              </span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function Dashboard() {
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [recentActivity, setRecentActivity] = useState<AuditLogRow[]>([]);

  const load = useCallback(async () => {
    const res = await api.stats();
    if (res.ok && res.data) {
      setStats(res.data);
    } else if (!res.ok) {
      toast.error(res.error ?? "Failed to load platform stats");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    // Trends and recent activity don't need the 8s poll the ledger rows use — load once.
    (async () => {
      const res = await api.analytics("30d");
      if (res.ok && res.data) setAnalytics(res.data);
    })();
    (async () => {
      const res = await api.auditLogs({ limit: 8 });
      if (res.ok && res.data) setRecentActivity(res.data.logs);
    })();
  }, []);

  const heroEarnings = stats
    ? stats.creatorEarnings.calls +
      stats.creatorEarnings.chat +
      stats.creatorEarnings.content +
      stats.creatorEarnings.subscriptions
    : null;

  return (
    <div className="space-y-10">
      <header className="border-b border-border pb-6">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Platform ledger</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Creator population, moderation counts, and money moved across calls, chat, content,
          and subscriptions.
        </p>
      </header>

      <section>
        <p className="text-sm text-muted-foreground">Total creator earnings, all time</p>
        <p className="mt-1 flex items-baseline gap-3 font-heading text-5xl font-semibold tracking-tight tabular-nums sm:text-6xl">
          {heroEarnings !== null ? (
            <NumberTicker value={heroEarnings} className="text-foreground tracking-tight" />
          ) : (
            <Skeleton className="h-12 w-48" />
          )}
          <span className="font-sans text-base font-normal text-muted-foreground">credits</span>
        </p>
        <div className="mt-4 h-px w-full bg-ring" />
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {GROUPS.map((group) => (
          <LedgerGroup key={group.title} title={group.title} rows={group.rows} stats={stats} />
        ))}
      </section>

      <section className="space-y-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight">Trends</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Earnings by day</CardTitle>
            </CardHeader>
            <CardContent className="h-64">
              {analytics ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.earnings}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      tickFormatter={dayLabel}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} width={32} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Area
                      type="monotone"
                      dataKey="calls"
                      stackId="1"
                      stroke="var(--chart-1)"
                      fill="var(--chart-1)"
                      fillOpacity={0.35}
                    />
                    <Area
                      type="monotone"
                      dataKey="chat"
                      stackId="1"
                      stroke="var(--chart-2)"
                      fill="var(--chart-2)"
                      fillOpacity={0.35}
                    />
                    <Area
                      type="monotone"
                      dataKey="content"
                      stackId="1"
                      stroke="var(--chart-3)"
                      fill="var(--chart-3)"
                      fillOpacity={0.35}
                    />
                    <Area
                      type="monotone"
                      dataKey="subscriptions"
                      stackId="1"
                      stroke="var(--chart-4)"
                      fill="var(--chart-4)"
                      fillOpacity={0.35}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Activity by day</CardTitle>
            </CardHeader>
            <CardContent className="h-64">
              {analytics ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.activity}>
                    <CartesianGrid vertical={false} stroke="var(--border)" />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      tickFormatter={dayLabel}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} width={32} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Line
                      type="monotone"
                      dataKey="calls"
                      stroke="var(--chart-1)"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="chatSessions"
                      stroke="var(--chart-2)"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="signups"
                      stroke="var(--chart-3)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            {recentActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing logged yet.</p>
            ) : (
              <AnimatedList>
                {recentActivity.map((row) => (
                  <div
                    key={row.id}
                    className="flex w-full items-center justify-between gap-2 border-b border-border/50 py-2 text-sm last:border-0"
                  >
                    <span className="font-mono text-xs text-foreground">{row.action}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {new Date(row.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </AnimatedList>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

export default function Home() {
  return (
    <AuthedShell>
      <Dashboard />
    </AuthedShell>
  );
}
