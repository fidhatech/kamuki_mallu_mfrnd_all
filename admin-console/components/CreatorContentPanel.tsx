"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { api } from "../lib/api";
import type { AdminContent } from "../lib/types";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { ContentThumb } from "./ContentThumb";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "./ui/empty";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Textarea } from "./ui/textarea";

type Visibility = "public" | "subscribers" | "paid";

/** Everything a creator has published, with the same take down / restore an
 * admin has on the dedicated Content page — plus the ability to publish a
 * new post as this creator, for cases (a moderation replacement, a creator
 * who needs help) where an admin does it on their behalf. */
export function CreatorContentPanel({ creatorId }: { creatorId: string }) {
  const [items, setItems] = useState<AdminContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [takedownTarget, setTakedownTarget] = useState<AdminContent | null>(null);
  const [reason, setReason] = useState("");
  const [postOpen, setPostOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await api.adminContent({ creatorId, limit: 60 });
    if (res.ok && res.data) setItems(res.data.content);
    else toast.error(res.error ?? "Failed to load content");
    setLoading(false);
  }, [creatorId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const restore = async (item: AdminContent) => {
    const res = await api.restoreContent(item.id);
    toast(res.ok ? "Post restored" : (res.error ?? "Failed to restore"));
    load();
  };

  const confirmTakedown = async () => {
    if (!takedownTarget || !reason.trim()) return;
    const res = await api.takedownContent(takedownTarget.id, reason.trim());
    toast(res.ok ? "Post taken down" : (res.error ?? "Failed to take down"));
    setTakedownTarget(null);
    setReason("");
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-muted-foreground">
          {loading ? "Loading content…" : `${items.length} post${items.length === 1 ? "" : "s"}`}
        </h3>
        <Button size="sm" onClick={() => setPostOpen(true)}>
          Post on behalf of creator
        </Button>
      </div>

      {!loading && items.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ImagePlus />
            </EmptyMedia>
            <EmptyTitle>No posts yet</EmptyTitle>
            <EmptyDescription>This creator hasn&apos;t published anything.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {items.map((item) => (
          <div
            key={item.id}
            className="animate-in fade-in slide-in-from-bottom-1 space-y-2 duration-300"
          >
            <ContentThumb mediaId={item.previewMediaId ?? item.mediaIds[0] ?? null} />
            <div className="flex flex-wrap items-center gap-1">
              <Badge variant={item.live ? "success" : "destructive"}>
                {item.live ? "live" : "down"}
              </Badge>
              <Badge variant="outline">{item.visibility}</Badge>
              {item.priceCredits !== null && (
                <Badge variant="outline">{item.priceCredits} coins</Badge>
              )}
            </div>
            {item.caption && (
              <p className="line-clamp-2 text-xs text-muted-foreground">{item.caption}</p>
            )}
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
              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                onClick={() => restore(item)}
              >
                Restore
              </Button>
            )}
          </div>
        ))}
      </div>

      <Dialog open={!!takedownTarget} onOpenChange={(open) => !open && setTakedownTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take down this post</DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the creator will see — required"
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

      <PostContentDialog
        creatorId={creatorId}
        open={postOpen}
        onOpenChange={setPostOpen}
        onPosted={load}
      />
    </div>
  );
}

function PostContentDialog({
  creatorId,
  open,
  onOpenChange,
  onPosted,
}: {
  creatorId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPosted: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [priceCredits, setPriceCredits] = useState(10);
  const [posting, setPosting] = useState(false);

  const reset = () => {
    setFile(null);
    setPreviewUrl(null);
    setCaption("");
    setVisibility("public");
    setPriceCredits(10);
    if (fileRef.current) fileRef.current.value = "";
  };

  const pickFile = (f: File | null) => {
    setFile(f);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return f ? URL.createObjectURL(f) : null;
    });
  };

  const publish = async () => {
    if (!file) return;
    setPosting(true);
    try {
      const presign = await api.adminCreatorMediaUploadUrl(creatorId, {
        kind: "content",
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (!presign.ok || !presign.data) {
        toast.error(presign.error ?? "Could not start the upload");
        return;
      }

      // The bytes go straight to storage — this presigned PUT never touches
      // our own API, same rule the mobile client's uploader follows.
      const put = await fetch(presign.data.uploadUrl, {
        method: "PUT",
        headers: presign.data.headers,
        body: file,
      });
      if (!put.ok) {
        toast.error(`Upload rejected by storage (${put.status}).`);
        return;
      }

      const confirm = await api.adminCreatorMediaConfirm(creatorId, presign.data.mediaId);
      if (!confirm.ok) {
        toast.error(confirm.error ?? "Could not confirm the upload");
        return;
      }

      const post = await api.createContentForCreator(creatorId, {
        caption: caption.trim() || undefined,
        mediaIds: [presign.data.mediaId],
        visibility,
        priceCredits: visibility === "paid" ? priceCredits : undefined,
      });
      if (!post.ok) {
        toast.error(post.error ?? "Could not publish the post");
        return;
      }

      toast.success("Posted on the creator's behalf");
      reset();
      onOpenChange(false);
      onPosted();
    } finally {
      setPosting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Post on behalf of this creator</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Media</Label>
            {previewUrl ? (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="block aspect-video w-full overflow-hidden rounded-lg border border-border bg-muted"
              >
                {file?.type.startsWith("video/") ? (
                  <video src={previewUrl} className="h-full w-full object-cover" muted />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewUrl} alt="" className="h-full w-full object-cover" />
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed border-border text-sm text-muted-foreground hover:bg-muted"
              >
                Choose a photo or video
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="post-caption">Caption</Label>
            <Textarea
              id="post-caption"
              rows={2}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Visibility</Label>
            <Select value={visibility} onValueChange={(v) => setVisibility(v as Visibility)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="public">Public</SelectItem>
                <SelectItem value="subscribers">Subscribers only</SelectItem>
                <SelectItem value="paid">Paid unlock</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {visibility === "paid" && (
            <div className="space-y-1.5">
              <Label htmlFor="post-price">Price (coins)</Label>
              <Input
                id="post-price"
                type="number"
                min={1}
                value={priceCredits}
                onChange={(e) => setPriceCredits(Number(e.target.value) || 0)}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!file || posting} onClick={publish}>
            {posting ? "Publishing…" : "Publish"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
