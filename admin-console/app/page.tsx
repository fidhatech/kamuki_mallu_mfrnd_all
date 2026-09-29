"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { MotionConfig, motion } from "motion/react";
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
import { BlurFade } from "../components/ui/blur-fade";
import { FlickeringGrid } from "../components/ui/flickering-grid";
import { MagicCard } from "../components/ui/magic-card";
import { NumberTicker } from "../components/ui/number-ticker";
import { Skeleton } from "../components/ui/skeleton";
import { api } from "../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../lib/pageCache";
import { humanizeAction, iconFor } from "../lib/auditLog";
import { relativeTime } from "../lib/format";
import { cn } from "../lib/utils";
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
      { label: "Earned from calls", read: (s) => s.creatorEarnings.calls },
      { label: "Earned from chat", read: (s) => s.creatorEarnings.chat },
      { label: "Earned from content", read: (s) => s.creatorEarnings.content },
      { label: "Earned from subscriptions", read: (s) => s.creatorEarnings.subscriptions },
    ],
  },
];

// One mapping, reused everywhere this console breaks earnings down by stream (this page,
// the creator detail page, the Subscribers tab) — an admin who has seen it once recognizes
// it everywhere: calls = rose (chart-1), chat = chart-2, content = chart-3, subs = chart-4.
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

const compact = (n: number) => new Intl.NumberFormat("en-IN", { notation: "compact" }).format(n);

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
    <MagicCard
      className="rounded-xl ring-1 ring-border"
      gradientFrom="var(--ring)"
      gradientTo="var(--primary)"
      gradientColor="var(--ring)"
      gradientOpacity={0.08}
      gradientSize={240}
    >
      <div className="p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-6 items-center justify-center rounded-full bg-accent text-sidebar-accent-foreground">
            <Icon className="size-3.5" />
          </span>
          {title}
        </h3>
        <dl className="mt-3 divide-y divide-border/70">
          {rows.map((row) => {
            const value = stats ? row.read(stats) : null;
            const flagged = row.flagIfPositive && value !== null && value > 0;
            return (
              <div key={row.label} className="flex items-baseline justify-between gap-4 py-2 last:pb-0">
                <dt className="text-sm text-muted-foreground">{row.label}</dt>
                <dd className={cn("font-mono text-sm tabular-nums", flagged ? "font-semibold text-destructive" : "text-foreground")}>
                  {value !== null ? <NumberTicker value={value} className="tracking-normal text-current" /> : "···"}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
    </MagicCard>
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
          className="flex w-full items-center gap-3 py-2.5 text-sm first:pt-0 last:pb-0"
        >
          {(() => {
            const { icon: Icon, tone } = iconFor(row.action);
            return (
              <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", tone)}>
                <Icon className="size-3.5" />
              </span>
            );
          })()}
          <span className="min-w-0 flex-1 truncate text-foreground">
            {humanizeAction(row.action)}
            {(row.actorName ?? row.phone) && (
              <span className="text-muted-foreground"> by {row.actorName ?? row.phone}</span>
            )}
          </span>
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
  read: (k: DashboardInsights["kpis"]) => number;
  decimals?: number;
  unit: string;
  /** Same reserved-red rule as the ledger rows: a takedown rate above zero is worth flagging. */
  flagIfPositive?: boolean;
  /** A coin figure: its glyph takes the brand colour, like every other coin on this page. */
  monetary?: boolean;
}

const KPI_SPECS: KpiSpec[] = [
  { label: "Average earned per live creator", icon: Coins, read: (k) => k.avgRevenuePerLiveCreator, unit: "coins", monetary: true },
  { label: "Average spend per paying user", icon: Coins, read: (k) => k.avgSpendPerPayingUser, unit: "coins", monetary: true },
  { label: "Posts taken down", icon: Percent, read: (k) => k.contentTakedownRate * 100, decimals: 1, unit: "%", flagIfPositive: true },
  { label: "Average call", icon: Phone, read: (k) => k.avgCallMinutes, decimals: 1, unit: "min" },
  { label: "Average chat", icon: MessageCircle, read: (k) => k.avgChatMinutes, decimals: 1, unit: "min" },
];

function KpiRow({ kpis }: { kpis: DashboardInsights["kpis"] | null }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {KPI_SPECS.map((spec) => {
        const value = kpis ? spec.read(kpis) : null;
        const flagged = spec.flagIfPositive && value !== null && value > 0;
        return (
          <MagicCard
            key={spec.label}
            className="rounded-xl ring-1 ring-border"
            gradientFrom="var(--ring)"
            gradientTo="var(--primary)"
            gradientColor="var(--ring)"
            gradientOpacity={0.08}
            gradientSize={180}
          >
            <div className="p-4">
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full",
                  spec.monetary ? "bg-accent text-sidebar-accent-foreground" : "bg-muted text-muted-foreground",
                )}
              >
                <spec.icon className="size-3.5" />
              </span>
              <p className="mt-3 text-xs text-muted-foreground">{spec.label}</p>
              <p className={cn("mt-1 font-heading text-2xl font-semibold tracking-tight", flagged ? "text-destructive" : "text-foreground")}>
                {value !== null ? (
                  <NumberTicker value={value} decimalPlaces={spec.decimals ?? 0} className="tracking-tight text-current" />
                ) : (
                  "···"
                )}
                <span className="ml-1 font-sans text-sm font-normal text-muted-foreground">{spec.unit}</span>
              </p>
            </div>
          </MagicCard>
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
                  {r.earnedToday.toLocaleString("en-IN")}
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
              {points.map((p, i) => (
                <motion.div
                  key={p.hour}
                  title={`${String(p.hour).padStart(2, "0")}:00 UTC, ${p.count} session${p.count === 1 ? "" : "s"}`}
                  className="flex-1 rounded-sm bg-ring"
                  initial={{ height: "6%" }}
                  animate={{ height: `${Math.max(6, (p.count / max) * 100)}%` }}
                  transition={{ duration: 0.5, delay: i * 0.02, ease: "easeOut" }}
                  style={{ opacity: p.count === 0 ? 0.12 : 0.35 + (p.count / max) * 0.65 }}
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

const K = {
  stats: cacheKey("dash", "stats"),
  analytics: cacheKey("dash", "analytics"),
  insights: cacheKey("dash", "insights"),
  activity: cacheKey("dash", "activity"),
};

function Dashboard() {
  const [stats, setStats] = useState<PlatformStats | null>(() => cacheGet<PlatformStats>(K.stats) ?? null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(() => cacheGet<AnalyticsResponse>(K.analytics) ?? null);
  const [insights, setInsights] = useState<DashboardInsights | null>(() => cacheGet<DashboardInsights>(K.insights) ?? null);
  const [recentActivity, setRecentActivity] = useState<AuditLogRow[]>(() => cacheGet<AuditLogRow[]>(K.activity) ?? []);
  const [newActivityIds, setNewActivityIds] = useState<Set<string>>(new Set());
  // Rows restored from the cache were already shown, so they don't animate in again as "new".
  const seenActivityIds = useRef<Set<string>>(new Set((cacheGet<AuditLogRow[]>(K.activity) ?? []).map((r) => r.id)));

  const load = useCallback(async () => {
    const res = await api.stats();
    if (res.ok && res.data) {
      setStats(res.data);
      cacheSet(K.stats, res.data);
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
      if (res.ok && res.data) {
        setAnalytics(res.data);
        cacheSet(K.analytics, res.data);
      }
    })();
  }, []);

  const loadInsights = useCallback(async () => {
    const res = await api.insights();
    if (res.ok && res.data) {
      setInsights(res.data);
      cacheSet(K.insights, res.data);
    }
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
      cacheSet(K.activity, res.data.logs);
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
    <MotionConfig reducedMotion="user">
    <div className="space-y-10">
      {/* The page's one loud moment: the brand band from the sign-in screen, carrying the number
       * the whole platform exists to grow, with the live counts beside it. */}
      <section className="relative overflow-hidden rounded-2xl bg-[radial-gradient(130%_140%_at_0%_0%,oklch(0.6_0.215_13),oklch(0.4_0.16_8)_50%,oklch(0.2_0.05_345))] text-white">
        <FlickeringGrid
          className="absolute inset-0 mask-[linear-gradient(to_left,black,transparent_75%)] motion-reduce:hidden"
          color="#ffffff"
          maxOpacity={0.16}
          flickerChance={0.08}
          squareSize={3}
          gridGap={6}
        />
        <div className="relative grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <h1 className="text-sm text-white/80">Creators have earned, all time</h1>
            <div className="mt-2 flex items-baseline gap-3 font-heading text-6xl font-semibold tracking-tight tabular-nums sm:text-7xl">
              {heroEarnings !== null ? (
                <NumberTicker value={heroEarnings} className="tracking-tight text-current" />
              ) : (
                <Skeleton className="h-16 w-56 bg-white/20" />
              )}
              <span className="font-sans text-lg font-normal text-white/75">coins</span>
            </div>

            {earnings && heroEarnings !== null && heroEarnings > 0 && (
              <div className="mt-6 max-w-xl">
                <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-white/15">
                  {EARNING_SEGMENTS.map((seg, i) => {
                    const pct = (earnings[seg.key] / heroEarnings) * 100;
                    if (pct <= 0) return null;
                    return (
                      <motion.div
                        key={seg.key}
                        className="h-full"
                        style={{ background: `rgb(255 255 255 / ${1 - i * 0.25})` }}
                        initial={{ width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: 0.8, delay: 0.2 + i * 0.1, ease: "easeOut" }}
                      />
                    );
                  })}
                </div>
                <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-white/80">
                  {EARNING_SEGMENTS.map((seg, i) => (
                    <div key={seg.key} className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full" style={{ background: `rgb(255 255 255 / ${1 - i * 0.25})` }} aria-hidden />
                      <dt>From {seg.label}</dt>
                      <dd className="font-mono tabular-nums text-white">{earnings[seg.key].toLocaleString("en-IN")}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>

          <dl className="grid grid-cols-3 gap-2 sm:gap-3 lg:w-[26rem]">
            {[
              { label: "Creators live", value: stats?.liveCreators, live: true },
              { label: "Active subscriptions", value: stats?.activeSubscriptions },
              { label: "Coins in wallets", value: stats?.creditsInCirculation },
            ].map((t) => (
              <div key={t.label} className="rounded-xl bg-white/10 p-3 ring-1 ring-white/15 backdrop-blur-sm">
                <dt className="flex items-center gap-1.5 text-xs text-white/75">
                  {t.live && (
                    <span className="relative flex size-2">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-white opacity-60 motion-reduce:hidden" />
                      <span className="relative inline-flex size-2 rounded-full bg-white" />
                    </span>
                  )}
                  {t.label}
                </dt>
                <dd className="mt-1 font-heading text-2xl font-semibold tracking-tight">
                  {t.value !== undefined ? <NumberTicker value={t.value} className="tracking-tight text-current" /> : "···"}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <BlurFade inView delay={0.05}>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {GROUPS.map((group) => (
          <LedgerGroup key={group.title} title={group.title} icon={group.icon} rows={group.rows} stats={stats} />
        ))}
      </section>
      </BlurFade>

      <BlurFade inView>
      <section className="space-y-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight">At a glance</h2>
        <KpiRow kpis={insights?.kpis ?? null} />
      </section>
      </BlurFade>

      <BlurFade inView>
      <section className="space-y-4">
        <h2 className="font-heading text-lg font-semibold tracking-tight">Right now</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <TopEarnersToday rows={insights?.topEarnersToday ?? null} />
          <HourlyHeatmap points={insights?.hourlyActivity ?? null} />
        </div>
      </section>
      </BlurFade>

      <BlurFade inView>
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
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} width={44} tickFormatter={compact} />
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
                    <YAxis tick={axisTick} axisLine={false} tickLine={false} width={44} tickFormatter={compact} />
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
      </BlurFade>
    </div>
    </MotionConfig>
  );
}

export default function Home() {
  return <Dashboard />;
}
