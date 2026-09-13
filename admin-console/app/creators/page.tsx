"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AuthedShell } from "../../components/AuthedShell";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import type { AdminCreator, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "suspended";

function CreatorsList() {
  const [creators, setCreators] = useState<AdminCreator[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  // Once the operator has paged past the first 50, the 8s poll stops
  // overwriting the list — otherwise it would collapse them back to page 1.
  const [paged, setPaged] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<AdminCreator | null>(null);
  const [reason, setReason] = useState("");

  const stateFor = (f: Filter) =>
    f === "live" ? "approved" : f === "suspended" ? "rejected" : undefined;

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminCreators({ limit: 50, state: stateFor(filter) });
    if (res.ok && res.data) {
      setCreators(res.data.creators);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load creators");
    }
    setLoading(false);
  }, [filter]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminCreators({ limit: 50, state: stateFor(filter), cursor: nextCursor });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setCreators((prev) => [...prev, ...res.data!.creators]);
      setNextCursor(res.data.nextCursor);
      setPaged(true);
    } else {
      toast.error(res.error ?? "Failed to load more creators");
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setPaged(false);
    loadFirstPage();
  }, [loadFirstPage]);

  useEffect(() => {
    const t = setInterval(() => {
      if (!paged) loadFirstPage();
    }, 8000);
    return () => clearInterval(t);
  }, [loadFirstPage, paged]);

  const restore = async (c: AdminCreator) => {
    const res = await api.restoreCreator(c.userId);
    toast(
      res.ok
        ? `${c.displayName ?? c.name ?? "Creator"} restored`
        : (res.error ?? "Failed to restore"),
    );
    loadFirstPage();
  };

  const confirmSuspend = async () => {
    if (!suspendTarget || !reason.trim()) return;
    const res = await api.suspendCreator(suspendTarget.userId, reason.trim());
    toast(
      res.ok
        ? `${suspendTarget.displayName ?? suspendTarget.name ?? "Creator"} suspended`
        : (res.error ?? "Failed to suspend"),
    );
    setSuspendTarget(null);
    setReason("");
    loadFirstPage();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "live", "suspended"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f === "live" ? "Live" : "Suspended"}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={loadFirstPage}>
          Refresh
        </Button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Creator</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Pricing</TableHead>
              <TableHead>Wallet</TableHead>
              <TableHead>Earned</TableHead>
              <TableHead>Subs · Posts</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && creators.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                  No creators.
                </TableCell>
              </TableRow>
            )}
            {creators.map((c) => (
              <TableRow key={c.userId}>
                <TableCell>
                  <Link href={`/creators/${c.userId}`} className="font-medium hover:underline">
                    {c.displayName ?? c.name ?? c.userId}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{c.phone}</div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={c.live ? "secondary" : "destructive"}>
                      {c.live ? "live" : "suspended"}
                    </Badge>
                    {c.online && <Badge variant="outline">online</Badge>}
                    {c.inCall && <Badge variant="outline">in call</Badge>}
                    {c.inChat && <Badge variant="outline">in chat</Badge>}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  a{c.pricing.audioPerMinute} · v{c.pricing.videoPerMinute} · c
                  {c.pricing.chatPerMinute} · s{c.pricing.subscriptionWeekly}
                </TableCell>
                <TableCell className="font-mono">{c.walletBalance.toLocaleString()}</TableCell>
                <TableCell className="font-mono">{c.earningsTotal.toLocaleString()}</TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {c.stats.subscriberCount} · {c.stats.contentCount}
                </TableCell>
                <TableCell className="text-right">
                  {c.live ? (
                    <Button size="sm" variant="destructive" onClick={() => setSuspendTarget(c)}>
                      Suspend
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => restore(c)}>
                      Restore
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}

      <Dialog open={!!suspendTarget} onOpenChange={(open) => !open && setSuspendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Suspend {suspendTarget?.displayName ?? suspendTarget?.name ?? "creator"}
            </DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the creator will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!reason.trim()} onClick={confirmSuspend}>
              Suspend
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function CreatorsPage() {
  return (
    <AuthedShell>
      <CreatorsList />
    </AuthedShell>
  );
}
