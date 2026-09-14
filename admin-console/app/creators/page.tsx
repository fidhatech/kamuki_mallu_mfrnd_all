"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { AuthedShell } from "../../components/AuthedShell";
import { BulkActionBar } from "../../components/BulkActionBar";
import { CreatorAvatar } from "../../components/CreatorAvatar";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { api } from "../../lib/api";
import type { AdminCreator, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "suspended";

interface AppliedFilters {
  q: string;
  category: string;
  language: string;
}

const EMPTY_FILTERS: AppliedFilters = { q: "", category: "", language: "" };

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

  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [language, setLanguage] = useState("");
  const [applied, setApplied] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Debounce free-text filter input — a keystroke-per-request search is wasteful.
  useEffect(() => {
    const t = setTimeout(() => setApplied({ q, category, language }), 300);
    return () => clearTimeout(t);
  }, [q, category, language]);

  const stateFor = (f: Filter) =>
    f === "live" ? "approved" : f === "suspended" ? "rejected" : undefined;

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminCreators({
      limit: 50,
      state: stateFor(filter),
      q: applied.q || undefined,
      category: applied.category || undefined,
      language: applied.language || undefined,
    });
    if (res.ok && res.data) {
      setCreators(res.data.creators);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load creators");
    }
    setLoading(false);
  }, [filter, applied]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminCreators({
      limit: 50,
      state: stateFor(filter),
      cursor: nextCursor,
      q: applied.q || undefined,
      category: applied.category || undefined,
      language: applied.language || undefined,
    });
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
    setSelected(new Set());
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

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? new Set(creators.map((c) => c.userId)) : new Set());
  };

  const toggleOne = (userId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(userId);
    else next.delete(userId);
    setSelected(next);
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

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search by name…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <Input
          placeholder="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="max-w-40"
        />
        <Input
          placeholder="Language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="max-w-32"
        />
      </div>

      <BulkActionBar
        count={selected.size}
        onClear={() => setSelected(new Set())}
        actions={[
          {
            label: "Suspend",
            variant: "destructive",
            needsReason: true,
            onConfirm: async (reasonText) => {
              const res = await api.bulkSuspendCreators([...selected], reasonText!);
              toast(
                res.ok
                  ? `${res.data?.succeeded.length ?? 0} suspended${
                      res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                    }`
                  : (res.error ?? "Failed"),
              );
              setSelected(new Set());
              loadFirstPage();
            },
          },
          {
            label: "Restore",
            variant: "secondary",
            onConfirm: async () => {
              const res = await api.bulkRestoreCreators([...selected]);
              toast(
                res.ok
                  ? `${res.data?.succeeded.length ?? 0} restored${
                      res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                    }`
                  : (res.error ?? "Failed"),
              );
              setSelected(new Set());
              loadFirstPage();
            },
          },
        ]}
      />

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox
                  checked={creators.length > 0 && selected.size === creators.length}
                  onCheckedChange={(checked) => toggleAll(checked)}
                />
              </TableHead>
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
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  No creators.
                </TableCell>
              </TableRow>
            )}
            {creators.map((c) => (
              <TableRow key={c.userId} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
                <TableCell>
                  <Checkbox
                    checked={selected.has(c.userId)}
                    onCheckedChange={(checked) => toggleOne(c.userId, checked)}
                  />
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <CreatorAvatar
                      profilePhotoId={c.profilePhotoId}
                      label={c.displayName ?? c.name ?? c.userId}
                      size="sm"
                    />
                    <div>
                      <Link
                        href={`/creators/${c.userId}`}
                        className="font-medium hover:underline"
                      >
                        {c.displayName ?? c.name ?? c.userId}
                      </Link>
                      <div className="font-mono text-xs text-muted-foreground">{c.phone}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={c.live ? "success" : "destructive"}>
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
