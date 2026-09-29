"use client";

import { useCallback, useEffect, useState } from "react";
import { MotionConfig, motion } from "motion/react";
import { Filter, RotateCw, ScrollText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Skeleton } from "../../components/ui/skeleton";
import { KNOWN_ACTIONS, humanizeAction, iconFor } from "../../lib/auditLog";
import { shortenId } from "../../lib/format";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { cn } from "../../lib/utils";
import type { AuditLogRow } from "../../lib/types";

const ACTION_OPTIONS = [{ value: "all", label: "All actions" }, ...KNOWN_ACTIONS.map((a) => ({ value: a, label: humanizeAction(a) }))];

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

/** "Today", "Yesterday", then a plain date — the headings the timeline groups under. */
function dayLabel(d: Date): string {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function groupByDay(rows: AuditLogRow[]) {
  const groups: { label: string; rows: AuditLogRow[] }[] = [];
  for (const r of rows) {
    const label = dayLabel(new Date(r.createdAt));
    const last = groups[groups.length - 1];
    if (last?.label === label) last.rows.push(r);
    else groups.push({ label, rows: [r] });
  }
  return groups;
}

/** Each meta field as its own labelled chip, sentence-cased, with Mongo ids shortened the way
 * the rest of this console shortens them. Unexpected shapes fall back to JSON rather than
 * being hidden. */
function MetaChips({ meta }: { meta: Record<string, unknown> | null }) {
  if (!meta || Object.keys(meta).length === 0) return null;
  return (
    <dl className="mt-2 flex flex-wrap gap-1.5">
      {Object.entries(meta).map(([key, value]) => {
        const text =
          typeof value === "string" ? (OBJECT_ID_RE.test(value) ? shortenId(value) : value) : JSON.stringify(value);
        return (
          <div key={key} className="inline-flex max-w-full items-baseline gap-1 rounded-md bg-muted px-2 py-0.5 text-xs">
            <dt className="text-muted-foreground">{key.replace(/_/g, " ")}</dt>
            <dd className="truncate font-mono" title={text}>
              {text}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function Entry({ row, index }: { row: AuditLogRow; index: number }) {
  const { icon: Icon, tone } = iconFor(row.action);
  const at = new Date(row.createdAt);
  const who = row.actorName ?? row.phone ?? "Someone";

  return (
    <motion.li
      className="relative flex gap-4 pb-6 last:pb-0"
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.25, delay: Math.min(index, 12) * 0.03, ease: "easeOut" }}
    >
      {/* The rail: a hairline joining each glyph to the next, stopping at the last entry. */}
      <span className="absolute top-8 bottom-0 left-4 w-px -translate-x-1/2 bg-border in-[li:last-child]:hidden" aria-hidden />
      <span className={cn("relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-background", tone)}>
        <Icon className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
          <p className="text-sm">
            <span className="font-medium">{humanizeAction(row.action)}</span>
            <span className="text-muted-foreground"> by {who}</span>
          </p>
          <time dateTime={row.createdAt} title={at.toLocaleString()} className="font-mono text-xs text-muted-foreground tabular-nums">
            {at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
          </time>
        </div>
        {(row.actorName && row.phone) || row.ip ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {row.actorName && row.phone && <span className="font-mono">{row.phone}</span>}
            {row.actorName && row.phone && row.ip && ", "}
            {row.ip && (
              <>
                from <span className="font-mono">{row.ip}</span>
              </>
            )}
          </p>
        ) : null}
        <MetaChips meta={row.meta} />
      </div>
    </motion.li>
  );
}

const keyFor = (action: string) => cacheKey("audit", action);

function AuditLog() {
  const [rows, setRows] = useState<AuditLogRow[]>(() => cacheGet<AuditLogRow[]>(keyFor("all")) ?? []);
  const [action, setAction] = useState("all");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    // Show what this filter returned last time, if anything, while it re-fetches.
    const hit = cacheGet<AuditLogRow[]>(keyFor(action));
    if (hit) setRows(hit);
    const res = await api.auditLogs({ action: action === "all" ? undefined : action, limit: 100 });
    if (res.ok && res.data) {
      setRows(res.data.logs);
      cacheSet(keyFor(action), res.data.logs);
    } else {
      toast.error(res.error ?? "Failed to load audit log");
    }
    setLoading(false);
  }, [action]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const groups = groupByDay(rows);
  let running = 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Audit log</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Every sign-in and every change an admin makes, newest first.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={action} onValueChange={(v) => setAction(v ?? "all")}>
              <SelectTrigger size="sm" className="w-60">
                <Filter className="text-muted-foreground" />
                <SelectValue>{(v: string) => ACTION_OPTIONS.find((o) => o.value === v)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {ACTION_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={load} disabled={loading}>
              <RotateCw className={cn(loading && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </header>

        <div className="max-w-3xl">
          {loading && rows.length === 0 ? (
            <div className="space-y-6">
              <Skeleton className="h-4 w-24" />
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex gap-4">
                  <Skeleton className="size-8 rounded-full" />
                  <div className="flex-1 space-y-2 pt-1">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-card">
              <Empty className="py-16">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ScrollText />
                  </EmptyMedia>
                  <EmptyTitle>{action === "all" ? "Nothing logged yet" : `No “${humanizeAction(action)}” entries`}</EmptyTitle>
                  <EmptyDescription>
                    {action === "all"
                      ? "Entries appear here the first time someone signs in or an admin changes something."
                      : "Try another action, or look at everything."}
                  </EmptyDescription>
                </EmptyHeader>
                {action !== "all" && (
                  <EmptyContent>
                    <Button size="sm" variant="outline" onClick={() => setAction("all")}>
                      Show all actions
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            </div>
          ) : (
            <div className="space-y-8">
              {groups.map((g) => (
                <section key={g.label} aria-label={g.label}>
                  <h2 className="sticky top-0 z-20 -mx-2 mb-4 bg-background/85 px-2 py-1 text-sm font-semibold backdrop-blur">
                    {g.label}
                    <span className="ml-2 font-normal text-muted-foreground">{g.rows.length}</span>
                  </h2>
                  <ol>
                    {g.rows.map((r) => (
                      <Entry key={r.id} row={r} index={running++} />
                    ))}
                  </ol>
                </section>
              ))}
              {rows.length === 100 && (
                <p className="text-xs text-muted-foreground">
                  Showing the latest 100 entries. Filter by action to look further back.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}

export default function AuditLogPage() {
  return <AuditLog />;
}
