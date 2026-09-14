"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import {
  Coins,
  Image as ImageIcon,
  MessageCircle,
  Percent,
  Phone,
  Users as UsersIcon,
  Wallet,
  type LucideIcon,
} from "lucide-react";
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
import { CreatorAvatar } from "../components/CreatorAvatar";
import { rankClass } from "../components/SpendSignal";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { MagicCard } from "../components/ui/magic-card";
import { NumberTicker } from "../components/ui/number-ticker";
import { Skeleton } from "../components/ui/skeleton";
import { api } from "../lib/api";
import { humanizeAction } from "../lib/auditLog";
import { relativeTime } from "../lib/format";
import type { AnalyticsResponse, AuditLogRow, DashboardInsights, PlatformStats } from "../lib/types";

interface Row {
  label: string;
  read: (s: PlatformStats) => number;
  /** Reuses this console's one reserved-red rule: a moderation count that isn't zero
   *  is worth flagging the same way a suspended badge is, not a neutral figure. */
  flagIfPositive?: boolean;
}

const GROUPS: { title: string; icon: typeof UsersIcon; rows: Row[] }[] = [
  {
    title: "Population",
    icon: UsersIcon,
    rows: [
      { label: "Users", read: (s) => s.users },
      { label: "Creators", read: (s) => s.creators },
      { label: "Live", read: (s) => s.liveCreators },
      { label: "Suspended", read: (s) => s.suspendedCreators, flagIfPositive: true },
    ],
  },
  {
    title: "Content & activity",
    icon: ImageIcon,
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
    icon: Wallet,
    rows: [
      { label: "Coins in circulation", read: (s) => s.creditsInCirculation },
      { label: "Earned · calls", read: (s) => s.creatorEarnings.calls },
      { label: "Earned · chat", read: (s) => s.creatorEarnings.chat },
      { label: "Earned · content", read: (s) => s.creatorEarnings.content },
      { label: "Earned · subscriptions", read: (s) => s.creatorEarnings.subscriptions },
    ],
  },
];

// One mapping, reused everywhere this console breaks earnings down by stream (this page,
// the creator detail page, the Subscribers tab) — an admin who has seen it once recognizes
// it everywhere: calls = amber (chart-1), chat = chart-2, content = chart-3, subs = chart-4.
const EARNING_SEGMENTS = [
  { key: "calls" as const, label: "calls", color: "var(--chart-1)" },
  { key: "chat" as const, label: "chat", color: "var(--chart-2)" },
  { key: "content" as const, label: "content", color: "var(--chart-3)" },
  { key: "subscriptions" as const, label: "subscriptions", color: "var(--chart-4)" },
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

function ChartLegend({ items }: { items: { key: string; label: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 pt-3">
      {items.map((it) => (
        <div key={it.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="inline-block size-1.5 rounded-full" style={{ background: it.color }} />
          {it.label}
        </div>
      ))}
    </div>
  );
}

function LedgerGroup({
  title,
  icon: Icon,
  rows,
  stats,
}: {
  title: string;
  icon: typeof UsersIcon;
  rows: Row[];
  stats: PlatformStats | null;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <Icon className="size-3.5" />
          {title}
        </CardTitle>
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

/** A genuinely live feed, not a decoration: only rows this page hasn't shown before animate
 * in (the first load's whole page counts as new, which is the one deliberate entrance this
 * page gets) — a poll that never changes never animates anything. `newIds` is computed by
 * the caller at fetch time, not here, so this component never touches a ref during render. */
function ActivityFeed({ rows, newIds }: { rows: AuditLogRow[]; newIds: Set<string> }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing logged yet.</p>;
  }

  return (
    <div className="divide-y divide-border/50">
      {rows.map((row) => (
        <motion.div
          key={row.id}
          layout
          initial={newIds.has(row.id) ? { opacity: 0, y: -8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 350, damping: 40 }}
          className="flex w-full items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0"
        >
          <span className="text-foreground">{humanizeAction(row.action)}</span>
          <span
            className="font-mono text-xs text-muted-foreground"
            title={new Date(row.createdAt).toLocaleString()}
          >
            {relativeTime(row.createdAt)}
          </span>
        </motion.div>
      ))}
    </div>
  );
}

interface KpiSpec {
  label: string;
  icon: LucideIcon;
  read: (k: DashboardInsights["kpis"]) => string;
  /** Same reserved-red rule as the ledger rows: a takedown rate above zero is worth flagging. */
  flagIfPositive?: boolean;
  /** Gold, same as every other coin figure on this page — a monetary tile, not just a count. */
  monetary?: boolean;
}

const KPI_SPECS: KpiSpec[] = [
  {
    label: "Avg. earned / live creator",
    icon: Coins,
    read: (k) => `${k.avgRevenuePerLiveCreator.toLocaleString()} coins`,
    monetary: true,
  },
  {
    label: "Avg. spend / paying user",
    icon: Coins,
    read: (k) => `${k.avgSpendPerPayingUser.toLocaleString()} coins`,
    monetary: true,
  },
  {
    label: "Content takedown rate",
    icon: Percent,
    read: (k) => `${(k.contentTakedownRate * 100).toFixed(1)}%`,
    flagIfPositive: true,
  },
  {
    label: "Avg. call length",
    icon: Phone,
    read: (k) => `${k.avgCallMinutes.toFixed(1)} min`,
  },
  {
    label: "Avg. chat length",
    icon: MessageCircle,
    read: (k) => `${k.avgChatMinutes.toFixed(1)} min`,
  },
];

function KpiRow({ kpis }: { kpis: DashboardInsights["kpis"] | null }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {KPI_SPECS.map((spec) => {
        const flagged = spec.flagIfPositive && kpis && kpis.contentTakedownRate > 0;
        return (
          <Card key={spec.label} size="sm">
            <CardContent className="pt-6">
              <spec.icon className={`size-4 ${spec.monetary ? "text-ring" : "text-muted-foreground"}`} />
              <p className="mt-2 text-xs text-muted-foreground">{spec.label}</p>
              <p
                className={`mt-0.5 font-mono text-lg font-semibold tabular-nums ${flagged ? "text-destructive" : "text-foreground"}`}
              >
                {kpis ? spec.read(kpis) : "···"}
              </p>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

/** The all-time Creators leaderboard already exists as its own page — this is the
 * complementary "who's hot in the last 24h" view, small enough to live on the dashboard. */
function TopEarnersToday({ rows }: { rows: DashboardInsights["topEarnersToday"] | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Top earners, last 24h</CardTitle>
      </CardHeader>
      <CardContent>
        {!rows ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody has earned anything in the last 24h.</p>
        ) : (
          <div className="divide-y divide-border/50">
            {rows.map((r, i) => (
              <Link
                key={r.userId}
                href={`/creators/${r.userId}`}
                className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0 hover:opacity-80"
              >
                <span className={`w-4 text-right ${rankClass(i + 1)}`}>{i + 1}</span>
                <CreatorAvatar profilePhotoId={r.profilePhotoId} label={r.name ?? r.userId} size="sm" />
                <span className="flex-1 truncate text-sm font-medium">{r.name ?? "Unnamed creator"}</span>
                <span className="flex items-center gap-1 font-mono text-sm tabular-nums">
                  <Coins className="size-3.5 text-ring" />
                  {r.earnedToday.toLocaleString()}
                </span>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const HOUR_LABELS = [0, 6, 12, 18, 23];

/** When the platform is actually busy, not just which day — a heatmap strip answers a
 * question none of the daily trend lines can. UTC hours, called out in the label so nobody
 * reads it as their own local time. */
function HourlyHeatmap({ points }: { points: DashboardInsights["hourlyActivity"] | null }) {
  const max = points ? Math.max(1, ...points.map((p) => p.count)) : 1;
  const busiest = points?.reduce((best, p) => (p.count > best.count ? p : best), points[0]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Busiest hours, last 7 days (UTC)</CardTitle>
      </CardHeader>
      <CardContent>
        {!points ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <div className="flex h-24 items-end gap-[3px]">
              {points.map((p) => (
                <div
                  key={p.hour}
                  title={`${String(p.hour).padStart(2, "0")}:00 UTC — ${p.count} session${p.count === 1 ? "" : "s"}`}
                  className="flex-1 rounded-sm bg-ring transition-opacity"
                  style={{
                    height: `${Math.max(6, (p.count / max) * 100)}%`,
                    opacity: p.count === 0 ? 0.12 : 0.35 + (p.count / max) * 0.65,
                  }}
                />
              ))}
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground">
              {HOUR_LABELS.map((h) => (
                <span key={h}>{String(h).padStart(2, "0")}</span>
              ))}
            </div>
            {busiest && busiest.count > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                Busiest: <span className="font-mono text-foreground">{String(busiest.hour).padStart(2, "0")}:00</span> UTC
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Dashboard() {
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [recentActivity, setRecentActivity] = useState<AuditLogRow[]>([]);
  const [newActivityIds, setNewActivityIds] = useState<Set<string>>(new Set());
  const seenActivityIds = useRef<Set<string>>(new Set());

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
    // Trends move slowly (a day at a time) — no need for the 8s ledger poll's cadence.
    (async () => {
      const res = await api.analytics("30d");
      if (res.ok && res.data) setAnalytics(res.data);
    })();
  }, []);

  const loadInsights = useCallback(async () => {
    const res = await api.insights();
    if (res.ok && res.data) setInsights(res.data);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadInsights();
    // Several aggregates behind this one — a slower cadence than the plain-count ledger poll.
    const t = setInterval(loadInsights, 30000);
    return () => clearInterval(t);
  }, [loadInsights]);

  const loadActivity = useCallback(async () => {
    const res = await api.auditLogs({ limit: 8 });
    if (res.ok && res.data) {
      const fresh = new Set(
        res.data.logs.filter((r) => !seenActivityIds.current.has(r.id)).map((r) => r.id),
      );
      seenActivityIds.current = new Set(res.data.logs.map((r) => r.id));
      setRecentActivity(res.data.logs);
      setNewActivityIds(fresh);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadActivity();
    // This is the one feed on the page that's actually worth polling fast enough to feel
    // live — an admin watching it should see a sign-in or an override land in real time.
    const t = setInterval(loadActivity, 15000);
    return () => clearInterval(t);
  }, [loadActivity]);

  const earnings = stats?.creatorEarnings ?? null;
  const heroEarnings = earnings
    ? earnings.calls + earnings.chat + earnings.content + earnings.subscriptions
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
        <MagicCard
          className="rounded-lg ring-1 ring-foreground/5"
          gradientFrom="var(--ring)"
          gradientTo="var(--ring)"
          gradientColor="var(--ring)"
          gradientOpacity={0.12}
          gradientSize={280}
        >
          <div className="p-6">
            <p className="text-sm text-muted-foreground">Total creator earnings, all time</p>
            <div className="mt-1 flex items-baseline gap-3 font-heading text-6xl font-semibold tracking-tight tabular-nums sm:text-7xl">
              <Coins className="size-9 shrink-0 self-center text-ring sm:size-11" />
              {heroEarnings !== null ? (
                <NumberTicker value={heroEarnings} className="text-foreground tracking-tight" />
              ) : (
                <Skeleton className="h-14 w-56" />
              )}
              <span className="font-sans text-base font-normal text-muted-foreground">coins</span>
            </div>

            {earnings && heroEarnings !== null && heroEarnings > 0 && (
              <div className="mt-5 max-w-xl space-y-2">
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  {EARNING_SEGMENTS.map((seg) => {
                    const pct = (earnings[seg.key] / heroEarnings) * 100;
                    if (pct <= 0) return null;
                    return (
                      <div key={seg.key} style={{ width: `${pct}%`, background: seg.color }} className="h-full" />
                    );
                  })}
                </div>
                <ChartLegend items={EARNING_SEGMENTS} />
              </div>
            )}
          </div>
        </MagicCard>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {GROUPS.map((group) => (
          <LedgerGroup key={group.title} title={group.title} icon={group.icon} rows={group.rows} stats={stats} />
        ))}
      </section>

      <section className="space-y-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight">At a glance</h2>
        <KpiRow kpis={insights?.kpis ?? null} />
      </section>

      <section className="space-y-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight">Right now</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <TopEarnersToday rows={insights?.topEarnersToday ?? null} />
          <HourlyHeatmap points={insights?.hourlyActivity ?? null} />
        </div>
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
                    <defs>
                      {EARNING_SEGMENTS.map((seg) => (
                        <linearGradient key={seg.key} id={`fill-${seg.key}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={seg.color} stopOpacity={0.45} />
                          <stop offset="95%" stopColor={seg.color} stopOpacity={0.03} />
                        </linearGradient>
                      ))}
                    </defs>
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
                    {EARNING_SEGMENTS.map((seg) => (
                      <Area
                        key={seg.key}
                        type="monotone"
                        dataKey={seg.key}
                        stackId="1"
                        stroke={seg.color}
                        fill={`url(#fill-${seg.key})`}
                      />
                    ))}
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </CardContent>
            {analytics && <div className="px-6 pb-4"><ChartLegend items={EARNING_SEGMENTS} /></div>}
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
                      activeDot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="chatSessions"
                      stroke="var(--chart-2)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="signups"
                      stroke="var(--chart-3)"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <Skeleton className="h-full w-full" />
              )}
            </CardContent>
            {analytics && (
              <div className="px-6 pb-4">
                <ChartLegend
                  items={[
                    { key: "calls", label: "calls", color: "var(--chart-1)" },
                    { key: "chatSessions", label: "chat sessions", color: "var(--chart-2)" },
                    { key: "signups", label: "signups", color: "var(--chart-3)" },
                  ]}
                />
              </div>
            )}
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recent activity</CardTitle>
          </CardHeader>
          <CardContent>
            <ActivityFeed rows={recentActivity} newIds={newActivityIds} />
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

export default function Home() {
  return <Dashboard />;
}
