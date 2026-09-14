"use client";

import { useCallback, useEffect, useState } from "react";
import { ImageOff, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { BulkActionBar } from "../../components/BulkActionBar";
import { ResolvedMedia } from "../../components/ContentThumb";
import { Segmented } from "../../components/Segmented";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import type { AdminContent, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "down";
type Visibility = "" | "public" | "subscribers" | "paid";

const STATUS_OPTIONS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "down", label: "Taken down" },
];

const VISIBILITY_FILTERS: { value: Visibility; label: string }[] = [
  { value: "", label: "All visibility" },
  { value: "public", label: "Public" },
  { value: "subscribers", label: "Subscribers" },
  { value: "paid", label: "Paid" },
];

function ContentList() {
  const [content, setContent] = useState<AdminContent[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paged, setPaged] = useState(false);
  const [takedownTarget, setTakedownTarget] = useState<AdminContent | null>(null);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<AdminContent | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);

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

  const openPreview = (item: AdminContent) => {
    const coverId = item.previewMediaId ?? item.mediaIds[0] ?? null;
    setPreviewIndex(Math.max(0, item.mediaIds.indexOf(coverId ?? "")));
    setPreview(item);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={filter} onChange={setFilter} options={STATUS_OPTIONS} />

        <div className="h-5 w-px bg-border" aria-hidden />

        <Select
          value={visibility || "all"}
          onValueChange={(v) => setVisibility(v === "all" ? "" : (v as Visibility))}
        >
          <SelectTrigger size="sm" className="w-40">
            <SelectValue>{(v: string) => VISIBILITY_FILTERS.find((f) => (f.value || "all") === v)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {VISIBILITY_FILTERS.map((v) => (
              <SelectItem key={v.value || "all"} value={v.value || "all"}>
                {v.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          placeholder="Search captions…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-56"
        />

        <Button size="icon-sm" variant="ghost" onClick={loadFirstPage} aria-label="Refresh" className="ml-auto">
          <RotateCw />
        </Button>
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

      {!loading && content.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImageOff />
            </EmptyMedia>
            <EmptyTitle>No posts found</EmptyTitle>
            <EmptyDescription>
              {appliedQ || visibility || filter !== "all"
                ? "Nothing matches these filters."
                : "Nothing has been posted yet."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {content.length > 0 && (
        <>
          <label className="flex w-fit items-center gap-2 text-sm text-muted-foreground">
            <Checkbox
              checked={selected.size === content.length}
              onCheckedChange={(checked) => toggleAll(checked)}
            />
            Select all {content.length}
          </label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {content.map((item) => (
            <div
              key={item.id}
              className="group animate-in fade-in slide-in-from-bottom-1 space-y-2 duration-300"
            >
              <div className="relative">
                <button
                  type="button"
                  onClick={() => openPreview(item)}
                  className="block w-full overflow-hidden rounded-lg ring-1 ring-transparent transition-shadow focus-visible:outline-none focus-visible:ring-ring"
                >
                  <ResolvedMedia mediaId={item.previewMediaId ?? item.mediaIds[0] ?? null} />
                </button>
                <div className="absolute top-1.5 left-1.5">
                  <Checkbox
                    checked={selected.has(item.id)}
                    onCheckedChange={(checked) => toggleOne(item.id, checked)}
                    className="border-background/80 bg-background/70 backdrop-blur data-[state=checked]:bg-primary"
                  />
                </div>
                <div className="absolute top-1.5 right-1.5">
                  <Badge variant={item.live ? "success" : "destructive"}>
                    {item.live ? "live" : "down"}
                  </Badge>
                </div>
                {item.mediaIds.length > 1 && (
                  <Badge
                    variant="outline"
                    className="absolute bottom-1.5 right-1.5 border-transparent bg-background/70 backdrop-blur"
                  >
                    {item.mediaIds.length} items
                  </Badge>
                )}
              </div>

              {item.caption && (
                <p className="line-clamp-2 text-xs text-muted-foreground">{item.caption}</p>
              )}
              <div className="flex flex-wrap items-center gap-1">
                <Badge variant="outline">{item.visibility}</Badge>
                {item.priceCredits !== null && (
                  <Badge variant="outline">{item.priceCredits} coins</Badge>
                )}
              </div>
              <p className="truncate font-mono text-xs text-muted-foreground">{item.creatorId}</p>

              {item.live ? (
                <Button
                  size="sm"
                  variant="destructive"
                  className="w-full"
                  onClick={() => setTakedownTarget(item)}
                >
                  Take down
                </Button>
              ) : (
                <Button size="sm" variant="secondary" className="w-full" onClick={() => restore(item)}>
                  Restore
                </Button>
              )}
            </div>
          ))}
          </div>
        </>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}

      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{preview?.caption || "Untitled post"}</DialogTitle>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <ResolvedMedia
                mediaId={preview.mediaIds[previewIndex] ?? null}
                className="aspect-video max-h-[65vh] w-full"
                controls
              />
              {preview.mediaIds.length > 1 && (
                <div className="flex gap-2 overflow-x-auto">
                  {preview.mediaIds.map((id, i) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewIndex(i)}
                      className={`shrink-0 overflow-hidden rounded-md ring-2 transition-colors ${
                        i === previewIndex ? "ring-ring" : "ring-transparent"
                      }`}
                    >
                      <ResolvedMedia mediaId={id} className="size-14" />
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={preview.live ? "success" : "destructive"}>
                  {preview.live ? "live" : "down"}
                </Badge>
                <Badge variant="outline">{preview.visibility}</Badge>
                {preview.priceCredits !== null && (
                  <Badge variant="outline">{preview.priceCredits} coins</Badge>
                )}
              </div>
              <p className="font-mono text-xs text-muted-foreground">{preview.creatorId}</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
              Close
            </Button>
            {preview &&
              (preview.live ? (
                <Button
                  variant="destructive"
                  onClick={() => {
                    setTakedownTarget(preview);
                    setPreview(null);
                  }}
                >
                  Take down
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    restore(preview);
                    setPreview(null);
                  }}
                >
                  Restore
                </Button>
              ))}
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
  return <ContentList />;
}
