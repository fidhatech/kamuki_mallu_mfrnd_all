"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Globe,
  ImageOff,
  Layers,
  Lock,
  RotateCw,
  Search,
  Undo2,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { BulkActionBar } from "../../components/BulkActionBar";
import { ResolvedMedia } from "../../components/ContentThumb";
import { StatusTabs } from "../../components/StatusTabs";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Skeleton } from "../../components/ui/skeleton";
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { relativeTime, shortenId } from "../../lib/format";
import { cn } from "../../lib/utils";
import type { AdminContent, Cursor } from "../../lib/types";

type Filter = "all" | "live" | "down";
type Visibility = "all" | AdminContent["visibility"];

const STATUS_OPTIONS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "down", label: "Taken down" },
];

const VISIBILITY_OPTIONS: { value: Visibility; label: string }[] = [
  { value: "all", label: "Anyone" },
  { value: "public", label: "Public" },
  { value: "subscribers", label: "Subscribers" },
  { value: "paid", label: "Paid" },
];

const VISIBILITY_META: Record<AdminContent["visibility"], { label: string; icon: LucideIcon }> = {
  public: { label: "Public", icon: Globe },
  subscribers: { label: "Subscribers", icon: Users },
  paid: { label: "Paid", icon: Lock },
};

// The reasons moderators reach for most, one tap each. The creator sees the text, so it's
// written to them; the field stays editable for anything specific.
const QUICK_REASONS = [
  "Nudity or sexual content isn't allowed in public posts.",
  "This looks like spam or a scam.",
  "You don't appear to own the rights to this content.",
  "This post harasses or targets another person.",
];

const POLL_MS = 8000;

function VisibilityChip({ item, className }: { item: AdminContent; className?: string }) {
  const { label, icon: Icon } = VISIBILITY_META[item.visibility];
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", className)}>
      <Icon className="size-3" aria-hidden />
      {label}
      {item.visibility === "paid" && item.priceCredits !== null && `, ${item.priceCredits} coins`}
    </span>
  );
}

function Tile({
  item,
  index,
  fresh,
  selected,
  selecting,
  onSelect,
  onOpen,
  onTakedown,
  onRestore,
}: {
  item: AdminContent;
  index: number;
  fresh: boolean;
  selected: boolean;
  selecting: boolean;
  onSelect: (checked: boolean) => void;
  onOpen: () => void;
  onTakedown: () => void;
  onRestore: () => void;
}) {
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.3, delay: Math.min(index, 10) * 0.03, ease: "easeOut" }}
      className={cn(
        "group relative overflow-hidden rounded-xl bg-muted ring-1 ring-border transition-shadow",
        selected && "ring-2 ring-primary",
        // A post that arrived on the last poll glows once so it's noticed without a reload.
        fresh && "animate-[pulse-ring_2.4s_ease-out_1]",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${item.caption ? `"${item.caption.slice(0, 40)}"` : "post"} by ${shortenId(item.creatorId)}`}
        className="block w-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ResolvedMedia
          mediaId={item.previewMediaId ?? item.mediaIds[0] ?? null}
          className={cn(
            "aspect-[4/5] rounded-none transition-[filter,transform] duration-500 group-hover:scale-[1.02]",
            !item.live && "grayscale",
          )}
        />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-linear-to-t from-black/80 via-black/35 to-transparent" />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 p-3 text-left text-white">
          {item.caption && <span className="line-clamp-2 text-sm leading-snug">{item.caption}</span>}
          <span className="mt-1.5 flex items-center justify-between gap-2 text-white/75">
            <VisibilityChip item={item} />
            <span className="font-mono text-[0.7rem]">{shortenId(item.creatorId)}</span>
          </span>
        </span>
      </button>

      {!item.live && (
        <span className="pointer-events-none absolute inset-x-0 top-1/3 flex justify-center">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white backdrop-blur">
            <EyeOff className="size-3.5" />
            Taken down
          </span>
        </span>
      )}

      {/* Hidden until hover, focus or an active selection, so the wall reads as pictures first. */}
      <div
        className={cn(
          "absolute top-2 left-2 transition-opacity",
          selecting || selected ? "opacity-100" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
        )}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={(checked) => onSelect(checked)}
          aria-label="Select post"
          className="size-5 border-white/80 bg-black/40 backdrop-blur data-checked:border-primary data-checked:bg-primary"
        />
      </div>

      {item.mediaIds.length > 1 && (
        <span className="pointer-events-none absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-xs text-white backdrop-blur">
          <Layers className="size-3" />
          {item.mediaIds.length}
        </span>
      )}

      <div className="absolute right-2 bottom-14 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        {item.live ? (
          <Button size="xs" variant="secondary" className="bg-white/90 text-[#141216] hover:bg-white" onClick={onTakedown}>
            <EyeOff />
            Take down
          </Button>
        ) : (
          <Button size="xs" variant="secondary" className="bg-white/90 text-[#141216] hover:bg-white" onClick={onRestore}>
            <Undo2 />
            Restore
          </Button>
        )}
      </div>
    </motion.li>
  );
}

type ContentPage = { content: AdminContent[]; nextCursor: Cursor };
const keyFor = (filter: Filter, q: string, visibility: Visibility) => cacheKey("content", filter, q, visibility);

function ContentList() {
  const [initial] = useState(() => cacheGet<ContentPage>(keyFor("all", "", "all")));
  const [content, setContent] = useState<AdminContent[]>(initial?.content ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(!initial);
  const [loadingMore, setLoadingMore] = useState(false);
  const [paged, setPaged] = useState(false);
  const [takedownTarget, setTakedownTarget] = useState<AdminContent | null>(null);
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<AdminContent | null>(null);
  const [previewIndex, setPreviewIndex] = useState(0);

  const [q, setQ] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("all");
  const [appliedQ, setAppliedQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Ids seen on a previous load of the same filters: anything not in here arrived since.
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => setAppliedQ(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  const stateFor = (f: Filter) => (f === "live" ? "approved" : f === "down" ? "rejected" : undefined);

  const loadFirstPage = useCallback(async () => {
    const res = await api.adminContent({
      limit: 50,
      state: stateFor(filter),
      q: appliedQ || undefined,
      visibility: visibility === "all" ? undefined : visibility,
    });
    if (res.ok && res.data) {
      const rows = res.data.content;
      if (seen.current) {
        const prev = seen.current;
        setFresh(new Set(rows.filter((r) => !prev.has(r.id)).map((r) => r.id)));
      }
      seen.current = new Set(rows.map((r) => r.id));
      setContent(rows);
      setNextCursor(res.data.nextCursor);
      cacheSet(keyFor(filter, appliedQ, visibility), res.data);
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
      visibility: visibility === "all" ? undefined : visibility,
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
    // A filter change is a new list, not new arrivals — nothing should glow on it.
    seen.current = null;
    // Show what this exact query returned last time, if anything, while it re-fetches.
    const hit = cacheGet<ContentPage>(keyFor(filter, appliedQ, visibility));
    if (hit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setContent(hit.content);
      setNextCursor(hit.nextCursor);
    }
    setFresh(new Set());
    setLoading(true);
    setPaged(false);
    setSelected(new Set());
    loadFirstPage();
  }, [loadFirstPage, filter, appliedQ, visibility]);

  // Posts go live the moment they're published, so the wall keeps itself current — but stops
  // once someone has paged further down, where a refresh would yank the list out from under them.
  useEffect(() => {
    const t = setInterval(() => {
      if (!paged) loadFirstPage();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [loadFirstPage, paged]);

  const refresh = () => {
    setLoading(true);
    loadFirstPage();
  };

  const restore = async (item: AdminContent) => {
    const res = await api.restoreContent(item.id);
    if (res.ok) toast.success("Post restored");
    else toast.error(res.error ?? "Failed to restore");
    loadFirstPage();
  };

  const confirmTakedown = async () => {
    if (!takedownTarget || !reason.trim()) return;
    const res = await api.takedownContent(takedownTarget.id, reason.trim());
    if (res.ok) toast.success("Post taken down");
    else toast.error(res.error ?? "Failed to take down");
    setTakedownTarget(null);
    setReason("");
    loadFirstPage();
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

  const step = (by: number) => {
    if (!preview) return;
    const n = preview.mediaIds.length;
    setPreviewIndex((i) => (i + by + n) % n);
  };

  const filtered = appliedQ || visibility !== "all" || filter !== "all";
  // Skeletons only when there's nothing to show yet; a re-fetch keeps the current wall up.
  const skeleton = loading && content.length === 0;
  const allSelected = content.length > 0 && selected.size === content.length;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6 pb-20">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Content</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Posts go live the moment a creator publishes them. Review them here and take down
              anything that breaks the rules — the creator sees your reason.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pr-3 pl-2.5 text-sm"
              title={paged ? "Paused while you're looking at older posts" : "Checks for new posts every 8 seconds"}
            >
              <span className="relative flex size-2">
                {!paged && (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-50 motion-reduce:hidden" />
                )}
                <span className={cn("relative inline-flex size-2 rounded-full", paged ? "bg-muted-foreground" : "bg-primary")} />
              </span>
              {paged ? "Updates paused" : "Watching for new posts"}
            </span>
            <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
              <RotateCw className={cn(loading && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </header>

        <div className="flex flex-wrap items-center gap-3">
          <StatusTabs id="content-status" label="Filter by status" value={filter} onChange={setFilter} options={STATUS_OPTIONS} />
          <StatusTabs
            id="content-visibility"
            label="Filter by who can see it"
            value={visibility}
            onChange={setVisibility}
            options={VISIBILITY_OPTIONS}
          />
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Label htmlFor="content-search" className="sr-only">
              Search captions
            </Label>
            <Input
              id="content-search"
              placeholder="Search captions"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="pr-8 pl-9"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="Clear search"
                className="absolute inset-y-0 right-1 my-auto flex size-7 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        {!skeleton && content.length > 0 && (
          <label className="flex w-fit items-center gap-2 text-sm text-muted-foreground">
            <Checkbox
              checked={allSelected}
              onCheckedChange={(checked) => setSelected(checked ? new Set(content.map((c) => c.id)) : new Set())}
            />
            Select all {content.length}
            {nextCursor ? " loaded" : ""}
          </label>
        )}

        {skeleton ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {Array.from({ length: 10 }, (_, i) => (
              <li key={i}>
                <Skeleton className="aspect-[4/5] rounded-xl" />
              </li>
            ))}
          </ul>
        ) : content.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card">
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <ImageOff />
                </EmptyMedia>
                <EmptyTitle>{filtered ? "No posts match" : "No posts yet"}</EmptyTitle>
                <EmptyDescription>
                  {filtered
                    ? "Try a different status, audience or search."
                    : "New posts show up here on their own as creators publish them."}
                </EmptyDescription>
              </EmptyHeader>
              {filtered && (
                <EmptyContent>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFilter("all");
                      setVisibility("all");
                      setQ("");
                    }}
                  >
                    Clear filters
                  </Button>
                </EmptyContent>
              )}
            </Empty>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            <AnimatePresence initial={false}>
              {content.map((item, i) => (
                <Tile
                  key={item.id}
                  item={item}
                  index={i}
                  fresh={fresh.has(item.id)}
                  selected={selected.has(item.id)}
                  selecting={selected.size > 0}
                  onSelect={(checked) => toggleOne(item.id, checked)}
                  onOpen={() => openPreview(item)}
                  onTakedown={() => setTakedownTarget(item)}
                  onRestore={() => restore(item)}
                />
              ))}
            </AnimatePresence>
          </ul>
        )}

        {nextCursor && !skeleton && (
          <div className="flex justify-center">
            <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}

        {/* Selection floats over the wall so it stays in reach while scrolling a long grid. */}
        <AnimatePresence>
          {selected.size > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="fixed inset-x-4 bottom-4 z-40 mx-auto max-w-xl shadow-lg"
            >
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
                      if (res.ok) {
                        toast.success(
                          `${res.data?.succeeded.length ?? 0} taken down${
                            res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                          }`,
                        );
                      } else toast.error(res.error ?? "Failed");
                      setSelected(new Set());
                      loadFirstPage();
                    },
                  },
                  {
                    label: "Restore",
                    variant: "secondary",
                    onConfirm: async () => {
                      const res = await api.bulkRestoreContent([...selected]);
                      if (res.ok) {
                        toast.success(
                          `${res.data?.succeeded.length ?? 0} restored${
                            res.data?.failed.length ? `, ${res.data.failed.length} failed` : ""
                          }`,
                        );
                      } else toast.error(res.error ?? "Failed");
                      setSelected(new Set());
                      loadFirstPage();
                    },
                  },
                ]}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
          <DialogContent
            className="gap-0 p-0 sm:max-w-4xl"
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") step(1);
              if (e.key === "ArrowLeft") step(-1);
            }}
          >
            {preview && (
              <div className="grid md:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="relative flex min-h-72 items-center justify-center overflow-hidden bg-black md:rounded-l-xl">
                  <ResolvedMedia
                    key={preview.mediaIds[previewIndex]}
                    mediaId={preview.mediaIds[previewIndex] ?? null}
                    className="max-h-[70vh] w-full rounded-none bg-black"
                    controls
                    zoomable
                  />
                  {preview.mediaIds.length > 1 && (
                    <>
                      <Button
                        size="icon"
                        variant="secondary"
                        aria-label="Previous item"
                        className="absolute top-1/2 left-3 -translate-y-1/2 bg-white/85 text-[#141216] hover:bg-white"
                        onClick={() => step(-1)}
                      >
                        <ChevronLeft />
                      </Button>
                      <Button
                        size="icon"
                        variant="secondary"
                        aria-label="Next item"
                        className="absolute top-1/2 right-3 -translate-y-1/2 bg-white/85 text-[#141216] hover:bg-white"
                        onClick={() => step(1)}
                      >
                        <ChevronRight />
                      </Button>
                      <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-2.5 py-0.5 font-mono text-xs text-white">
                        {previewIndex + 1} / {preview.mediaIds.length}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-col gap-4 p-5">
                  <DialogHeader>
                    <DialogTitle className="leading-snug">{preview.caption || "No caption"}</DialogTitle>
                    <DialogDescription>
                      By <span className="font-mono">{shortenId(preview.creatorId)}</span>
                      {preview.publishedAt && `, published ${relativeTime(preview.publishedAt)}`}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={preview.live ? "success" : "destructive"}>{preview.live ? "Live" : "Taken down"}</Badge>
                    <Badge variant="outline">
                      <VisibilityChip item={preview} />
                    </Badge>
                  </div>
                  {preview.mediaIds.length > 1 && (
                    <div className="grid grid-cols-4 gap-1.5">
                      {preview.mediaIds.map((id, i) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setPreviewIndex(i)}
                          aria-label={`Show item ${i + 1}`}
                          aria-current={i === previewIndex}
                          className={cn(
                            "overflow-hidden rounded-md ring-2 transition-colors",
                            i === previewIndex ? "ring-primary" : "ring-transparent hover:ring-border",
                          )}
                        >
                          <ResolvedMedia mediaId={id} className="aspect-square rounded-none" />
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">Hover the image to zoom in.</p>
                  <DialogFooter className="mt-auto -mx-5 -mb-5 flex-row justify-end">
                    <Button variant="outline" onClick={() => setPreview(null)}>
                      Close
                    </Button>
                    {preview.live ? (
                      <Button
                        variant="destructive"
                        onClick={() => {
                          setTakedownTarget(preview);
                          setPreview(null);
                        }}
                      >
                        <EyeOff />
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
                        <Undo2 />
                        Restore
                      </Button>
                    )}
                  </DialogFooter>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        <Dialog
          open={!!takedownTarget}
          onOpenChange={(open) => {
            if (!open) {
              setTakedownTarget(null);
              setReason("");
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Take this post down?</DialogTitle>
              <DialogDescription>
                It disappears for everyone, along with its photos and videos. You can restore it later.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
              {QUICK_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  aria-pressed={reason === r}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-left text-xs transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    reason === r ? "border-primary bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
            <Label htmlFor="takedown-reason" className="sr-only">
              Reason
            </Label>
            <Textarea
              id="takedown-reason"
              placeholder="Tell the creator why (they'll see this)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setTakedownTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={!reason.trim()} onClick={confirmTakedown}>
                <EyeOff />
                Take down
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}

export default function ContentPage() {
  return <ContentList />;
}
