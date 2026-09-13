"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Area,
  AreaChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AuthedShell } from "../components/AuthedShell";
import { AnimatedList } from "../components/ui/animated-list";
import { BorderBeam } from "../components/ui/border-beam";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { DotPattern } from "../components/ui/dot-pattern";
import { MagicCard } from "../components/ui/magic-card";
import { NumberTicker } from "../components/ui/number-ticker";
import { Skeleton } from "../components/ui/skeleton";
import { api } from "../lib/api";
import type { AnalyticsResponse, AuditLogRow, PlatformStats } from "../lib/types";

const STAT_TILES: { key: string; label: string; read: (s: PlatformStats) => number }[] = [
  { key: "users", label: "Users", read: (s) => s.users },
  { key: "creators", label: "Creators", read: (s) => s.creators },
  { key: "live", label: "Live", read: (s) => s.liveCreators },
  { key: "suspended", label: "Suspended", read: (s) => s.suspendedCreators },
  { key: "posts", label: "Posts", read: (s) => s.content.total },
  { key: "takenDown", label: "Taken down", read: (s) => s.content.takenDown },
  { key: "activeSubs", label: "Active subscriptions", read: (s) => s.activeSubscriptions },
  { key: "calls", label: "Calls", read: (s) => s.calls },
  { key: "chatSessions", label: "Chat sessions", read: (s) => s.chatSessions },
  { key: "credits", label: "Credits in circulation", read: (s) => s.creditsInCirculation },
  { key: "earnCalls", label: "Earned · calls", read: (s) => s.creatorEarnings.calls },
  { key: "earnChat", label: "Earned · chat", read: (s) => s.creatorEarnings.chat },
  { key: "earnContent", label: "Earned · content", read: (s) => s.creatorEarnings.content },
  { key: "earnSubs", label: "Earned · subscriptions", read: (s) => s.creatorEarnings.subscriptions },
];

const dayLabel = (isoDate: string) => isoDate.slice(5); // "MM-DD"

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
    // Trends and recent activity don't need the 8s poll the point-in-time tiles use — load
    // once per mount.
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
    <div className="space-y-6">
      <section className="space-y-4">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Overview
        </h2>

        {/* The one deliberate gradient surface in the whole console — DESIGN.md's signature
         * move, used exactly once, for the single number that matters most on this screen. */}
        <div className="relative overflow-hidden rounded-[1.875rem] bg-gradient-to-br from-violet-600 via-violet-500 to-fuchsia-500 p-8 text-white">
          <DotPattern className="absolute inset-0 fill-white/10 [mask-image:radial-gradient(500px_circle_at_top_right,white,transparent)]" />
          <BorderBeam className="opacity-60" colorFrom="#ffffff" colorTo="#c4b5fd" />
          <p className="relative text-sm font-medium tracking-wide text-white/80 uppercase">
            Total creator earnings
          </p>
          <p className="relative mt-2 font-heading text-4xl font-semibold tabular-nums">
            {heroEarnings !== null ? (
              <NumberTicker value={heroEarnings} className="text-white" />
            ) : (
              <Skeleton className="h-10 w-32 bg-white/20" />
            )}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {STAT_TILES.map((tile) => (
            <MagicCard key={tile.key} className="rounded-2xl">
              <div className="p-4">
                <p className="text-xs font-normal tracking-wide text-muted-foreground uppercase">
                  {tile.label}
                </p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">
                  {stats ? <NumberTicker value={tile.read(stats)} /> : <Skeleton className="h-8 w-20" />}
                </p>
              </div>
            </MagicCard>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Trends
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Earnings by day</CardTitle>
            </CardHeader>
            <CardContent className="h-64">
              {analytics ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.earnings}>
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={dayLabel} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="calls"
                      stackId="1"
                      stroke="var(--chart-1)"
                      fill="var(--chart-1)"
                      fillOpacity={0.3}
                    />
                    <Area
                      type="monotone"
                      dataKey="chat"
                      stackId="1"
                      stroke="var(--chart-2)"
                      fill="var(--chart-2)"
                      fillOpacity={0.3}
                    />
                    <Area
                      type="monotone"
                      dataKey="content"
                      stackId="1"
                      stroke="var(--chart-3)"
                      fill="var(--chart-3)"
                      fillOpacity={0.3}
                    />
                    <Area
                      type="monotone"
                      dataKey="subscriptions"
                      stackId="1"
                      stroke="var(--chart-4)"
                      fill="var(--chart-4)"
                      fillOpacity={0.3}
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
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={dayLabel} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="calls" stroke="var(--chart-1)" dot={false} />
                    <Line
                      type="monotone"
                      dataKey="chatSessions"
                      stroke="var(--chart-2)"
                      dot={false}
                    />
                    <Line type="monotone" dataKey="signups" stroke="var(--chart-3)" dot={false} />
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
                    <span className="font-mono text-xs text-muted-foreground">{row.action}</span>
                    <span className="text-xs text-muted-foreground">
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
