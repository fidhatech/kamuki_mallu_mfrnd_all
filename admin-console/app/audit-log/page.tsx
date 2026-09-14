"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthedShell } from "../../components/AuthedShell";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import type { AuditLogRow } from "../../lib/types";

const ACTIONS = [
  "bypass_login",
  "bypass_created",
  "bypass_updated",
  "bypass_deleted",
  "admin_login",
  "admin_bootstrapped",
  "admin_override_creator",
] as const;

function formatMeta(meta: Record<string, unknown> | null) {
  if (!meta) return "—";
  return JSON.stringify(meta);
}

function AuditLog() {
  const [rows, setRows] = useState<AuditLogRow[]>([]);
  const [action, setAction] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await api.auditLogs({ action, limit: 100 });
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
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={action === undefined ? "default" : "outline"}
          onClick={() => setAction(undefined)}
        >
          All
        </Button>
        {ACTIONS.map((a) => (
          <Button
            key={a}
            size="sm"
            variant={action === a ? "default" : "outline"}
            onClick={() => setAction(a)}
          >
            {a}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={load}>
          Refresh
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
              <TableHead>Meta</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  No audit entries.
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell className="font-mono text-xs whitespace-nowrap text-muted-foreground">
                  {new Date(r.createdAt).toLocaleString()}
                </TableCell>
                <TableCell>
                  <Badge variant="outline">{r.action}</Badge>
                </TableCell>
                <TableCell className="font-mono text-xs">{r.actorId ?? "—"}</TableCell>
                <TableCell className="font-mono text-xs">{r.phone ?? "—"}</TableCell>
                <TableCell
                  className="max-w-xs truncate font-mono text-xs text-muted-foreground"
                  title={formatMeta(r.meta)}
                >
                  {formatMeta(r.meta)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {r.ip ?? "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default function AuditLogPage() {
  return (
    <AuthedShell>
      <AuditLog />
    </AuthedShell>
  );
}
