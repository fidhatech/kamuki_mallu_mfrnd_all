"use client";

import { useCallback, useEffect, useState } from "react";
import { ScrollText, RotateCw, Filter } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { KNOWN_ACTIONS, humanizeAction } from "../../lib/auditLog";
import { relativeTime, shortenId } from "../../lib/format";
import { api } from "../../lib/api";
import type { AuditLogRow } from "../../lib/types";

const ACTION_OPTIONS = [{ value: "all", label: "All actions" }, ...KNOWN_ACTIONS.map((a) => ({ value: a, label: humanizeAction(a) }))];

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

/** A raw `JSON.stringify` dump reads as noise — this renders each field as its own labelled
 * chip, sentence-cased, with any Mongo id shortened the same way the rest of this console
 * shortens ids. Good enough for the handful of shapes this log actually carries; falls back
 * to the same dump for anything unexpected rather than hiding data. */
function MetaChips({ meta }: { meta: Record<string, unknown> | null }) {
  if (!meta || Object.keys(meta).length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
      {Object.entries(meta).map(([key, value]) => {
        const text =
          typeof value === "string"
            ? OBJECT_ID_RE.test(value)
              ? shortenId(value)
              : value
            : JSON.stringify(value);
        return (
          <span key={key} className="whitespace-nowrap">
            <span className="text-muted-foreground">{key}: </span>
            {text}
          </span>
        );
      })}
    </div>
  );
}

function AuditLog() {
  const [rows, setRows] = useState<AuditLogRow[]>([]);
  const [action, setAction] = useState("all");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await api.auditLogs({ action: action === "all" ? undefined : action, limit: 100 });
    if (res.ok && res.data) {
      setRows(res.data.logs);
    } else {
      toast.error(res.error ?? "Failed to load audit log");
    }
    setLoading(false);
  }, [action]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Every sign-in and every admin change to the bypass registry, newest first.
        </p>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={action} onValueChange={(v) => setAction(v ?? "all")}>
          <SelectTrigger size="sm" className="w-56">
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

        <Button size="icon-sm" variant="ghost" onClick={load} aria-label="Refresh" className="ml-auto">
          <RotateCw />
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Actor</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Details</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <ScrollText />
                      </EmptyMedia>
                      <EmptyTitle>No audit entries</EmptyTitle>
                      <EmptyDescription>
                        {action !== "all" ? "Nothing logged for this action yet." : "Nothing logged yet."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell
                  className="font-mono text-xs whitespace-nowrap text-muted-foreground"
                  title={new Date(r.createdAt).toLocaleString()}
                >
                  {relativeTime(r.createdAt)}
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{humanizeAction(r.action)}</Badge>
                </TableCell>
                <TableCell className="text-sm">{r.actorName ?? "—"}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{r.phone ?? "—"}</TableCell>
                <TableCell className="text-xs text-foreground">
                  <MetaChips meta={r.meta} />
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">{r.ip ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function AuditLogPage() {
  return <AuditLog />;
}
