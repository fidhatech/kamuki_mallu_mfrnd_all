"use client";

import { useCallback, useEffect, useState } from "react";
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
import type { AdminContent, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "down";

function ContentList() {
  const [content, setContent] = useState<AdminContent[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paged, setPaged] = useState(false);
  const [takedownTarget, setTakedownTarget] = useState<AdminContent | null>(null);
  const [reason, setReason] = useState("");

  const stateFor = (f: Filter) =>
    f === "live" ? "approved" : f === "down" ? "rejected" : undefined;

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminContent({ limit: 50, state: stateFor(filter) });
    if (res.ok && res.data) {
      setContent(res.data.content);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Failed to load content");
    }
    setLoading(false);
  }, [filter]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.adminContent({ limit: 50, state: stateFor(filter), cursor: nextCursor });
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

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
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
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  No posts.
                </TableCell>
              </TableRow>
            )}
            {content.map((item) => (
              <TableRow key={item.id}>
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
