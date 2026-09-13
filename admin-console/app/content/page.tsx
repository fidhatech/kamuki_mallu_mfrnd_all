"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthedShell } from "../../components/AuthedShell";
import { BulkActionBar } from "../../components/BulkActionBar";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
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
import type { AdminContent, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "down";
type Visibility = "" | "public" | "subscribers" | "paid";

function ContentList() {
  const [content, setContent] = useState<AdminContent[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paged, setPaged] = useState(false);
  const [takedownTarget, setTakedownTarget] = useState<AdminContent | null>(null);
  const [reason, setReason] = useState("");

  const [q, setQ] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("");
  const [appliedQ, setAppliedQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => setAppliedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const stateFor = (f: Filter) =>
    f === "live" ? "approved" : f === "down" ? "rejected" : undefined;

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminContent({
      limit: 50,
      state: stateFor(filter),
      q: appliedQ || undefined,
      visibility: visibility || undefined,
    });
    if (res.ok && res.data) {
      setContent(res.data.content);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load content");
    }
    setLoading(false);
  }, [filter, appliedQ, visibility]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminContent({
      limit: 50,
      state: stateFor(filter),
      cursor: nextCursor,
      q: appliedQ || undefined,
      visibility: visibility || undefined,
    });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setContent((prev) => [...prev, ...res.data!.content]);
      setNextCursor(res.data.nextCursor);
      setPaged(true);
    } else {
      toast.error(res.error ?? "Failed to load more content");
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

  const restore = async (item: AdminContent) => {
    const res = await api.restoreContent(item.id);
    toast(res.ok ? "Post restored" : (res.error ?? "Failed to restore"));
    loadFirstPage();
  };

  const confirmTakedown = async () => {
    if (!takedownTarget || !reason.trim()) return;
    const res = await api.takedownContent(takedownTarget.id, reason.trim());
    toast(res.ok ? "Post taken down" : (res.error ?? "Failed to take down"));
    setTakedownTarget(null);
    setReason("");
    loadFirstPage();
  };

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? new Set(content.map((c) => c.id)) : new Set());
  };

  const toggleOne = (id: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "live", "down"] as const).map((f) => (
          <Button
            key={f}
            variant={filter === f ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f === "live" ? "Live" : "Taken down"}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={loadFirstPage}>
          Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search captions…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <Select value={visibility} onValueChange={(v) => setVisibility(v as Visibility)}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Visibility" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">All visibility</SelectItem>
            <SelectItem value="public">Public</SelectItem>
            <SelectItem value="subscribers">Subscribers</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <BulkActionBar
        count={selected.size}
        onClear={() => setSelected(new Set())}
        actions={[
          {
            label: "Take down",
            variant: "destructive",
            needsReason: true,
            onConfirm: async (reasonText) => {
              const res = await api.bulkTakedownContent([...selected], reasonText!);
              toast(
                res.ok
                  ? `${res.data?.succeeded.length ?? 0} taken down${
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
              const res = await api.bulkRestoreContent([...selected]);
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

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <Checkbox
                  checked={content.length > 0 && selected.size === content.length}
                  onCheckedChange={(checked) => toggleAll(checked)}
                />
              </TableHead>
              <TableHead>Post</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Visibility</TableHead>
              <TableHead>Media</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && content.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  No posts.
                </TableCell>
              </TableRow>
            )}
            {content.map((item) => (
              <TableRow
                key={item.id}
                className="animate-in fade-in slide-in-from-bottom-1 duration-300"
              >
                <TableCell>
                  <Checkbox
                    checked={selected.has(item.id)}
                    onCheckedChange={(checked) => toggleOne(item.id, checked)}
                  />
                </TableCell>
                <TableCell className="max-w-sm">
                  <p className="truncate">{item.caption ?? "—"}</p>
                  <p className="font-mono text-xs text-muted-foreground">{item.creatorId}</p>
                </TableCell>
                <TableCell>
                  <Badge variant={item.live ? "secondary" : "destructive"}>
                    {item.live ? "live" : "down"}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Badge variant="outline">{item.visibility}</Badge>
                    {item.priceCredits !== null && (
                      <Badge variant="outline">{item.priceCredits} cr</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {item.mediaIds.length} item(s)
                </TableCell>
                <TableCell className="text-right">
                  {item.live ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setTakedownTarget(item)}
                    >
                      Take down
                    </Button>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => restore(item)}>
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

      <Dialog open={!!takedownTarget} onOpenChange={(open) => !open && setTakedownTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take this post down</DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason for the takedown — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTakedownTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!reason.trim()} onClick={confirmTakedown}>
              Take down
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ContentPage() {
  return (
    <AuthedShell>
      <ContentList />
    </AuthedShell>
  );
}
