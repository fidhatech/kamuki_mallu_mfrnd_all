"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { acceptFor, humanBytes, uploadMedia } from "../../lib/upload";
import type { ContentItem, SessionUser, UnlockMode, Visibility } from "../../lib/types";
import {
  Btn,
  Empty,
  Field,
  Note,
  Panel,
  Progress,
  SelectField,
} from "../ui";
import { ContentCard } from "./ContentCard";

/** The creator's own content: publish a post, and see everything including unapproved work. */
export function ContentPanel({ user }: { user: SessionUser }) {
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [price, setPrice] = useState("50");
  const [unlockMode, setUnlockMode] = useState<UnlockMode>("permanent");
  const [hours, setHours] = useState("24");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await api.creatorContent(user.id, { limit: 30 });
    setLoading(false);
    if (!res.ok || !res.data) return setError(res.error ?? "could not load");
    setItems(res.data.content);
    setError(null);
  }, [user.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const publish = async () => {
    setError(null);
    setNote(null);
    if (files.length === 0) return setError("pick 1–10 files first");

    // Every file is presigned, PUT straight to S3, and confirmed before the post is created —
    // an unconfirmed mediaId is rejected by the content endpoint.
    const mediaIds: string[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const res = await uploadMedia(files[i], "content", (p) =>
        setProgress((i + p.ratio) / files.length),
      );
      if ("error" in res) {
        setProgress(null);
        return setError(`${files[i].name}: ${res.error}`);
      }
      mediaIds.push(res.mediaId);
    }
    setProgress(null);

    const created = await api.createContent({
      mediaIds,
      caption: caption.trim() || undefined,
      visibility,
      ...(visibility === "paid"
        ? {
            priceCredits: Number(price),
            unlockMode,
            ...(unlockMode === "timed" ? { unlockDurationHours: Number(hours) } : {}),
          }
        : {}),
    });

    if (!created.ok) return setError(created.error ?? "could not publish");

    setNote("created — pending moderation. Approve it from an admin tab to publish.");
    setFiles([]);
    setCaption("");
    load();
  };

  return (
    <div className="space-y-4">
      <Panel title="New post">
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={acceptFor("content")}
          hidden
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []).slice(0, 10));
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Btn tone="ghost" onClick={() => fileRef.current?.click()}>
            Pick media (1–10)
          </Btn>
          <span className="data text-xs text-dim">
            {files.length === 0
              ? "nothing selected"
              : files.map((f) => `${f.name} (${humanBytes(f.size)})`).join(", ")}
          </span>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Field
            label="Caption"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
          />
          <SelectField
            label="Visibility"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as Visibility)}
          >
            <option value="public">public</option>
            <option value="subscribers">subscribers</option>
            <option value="paid">paid</option>
          </SelectField>
          {visibility === "paid" && (
            <>
              <Field
                label="Price (credits)"
                inputMode="numeric"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
              <SelectField
                label="Unlock mode"
                value={unlockMode}
                onChange={(e) => setUnlockMode(e.target.value as UnlockMode)}
              >
                <option value="permanent">permanent</option>
                <option value="timed">timed</option>
              </SelectField>
              {unlockMode === "timed" && (
                <Field
                  label="Access window (hours)"
                  inputMode="numeric"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              )}
            </>
          )}
        </div>

        {progress !== null && (
          <div className="mt-3">
            <Progress ratio={progress} label="uploading to S3" />
          </div>
        )}

        <Btn tone="teal" className="mt-3" onClick={publish} disabled={progress !== null}>
          Publish
        </Btn>

        <Note tone="dim">
          A new post is created <span className="text-amber">pending</span> with no
          publishedAt — users cannot see it at all, not even locked, until a moderator
          approves it.
        </Note>
        {note && <Note tone="teal">{note}</Note>}
        {error && <Note tone="alert">{error}</Note>}
      </Panel>

      <Panel
        title={`My posts · ${items.length}`}
        right={
          <button onClick={load} className="data text-xs text-dim hover:text-ink">
            refresh
          </button>
        }
      >
        {loading ? (
          <Empty>Loading…</Empty>
        ) : items.length === 0 ? (
          <Empty>Nothing published yet.</Empty>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {items.map((c) => (
              <ContentCard
                key={c.id}
                item={c}
                ownerView
                onDeleted={(id) => setItems((prev) => prev.filter((x) => x.id !== id))}
              />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
