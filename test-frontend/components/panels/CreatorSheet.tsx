"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { ContentItem, CreatorProfileFull, Feature } from "../../lib/types";
import type { Switchboard } from "../../lib/useSwitchboard";
import {
  Badge,
  Btn,
  Empty,
  MediaThumb,
  Modal,
  Note,
  Panel,
  StatusDot,
  VerdictButton,
  reasonCopy,
} from "../ui";
import { ContentCard } from "./ContentCard";

/**
 * A creator's public profile. Everything on it — every button's state and its call to
 * action — comes from the per-feature verdicts the profile endpoint returns, in one
 * request. Nothing here compares a balance against a rate.
 */
export function CreatorSheet({
  creatorId,
  sb,
  onClose,
  onWalletChanged,
}: {
  creatorId: string;
  sb: Switchboard;
  onClose: () => void;
  onWalletChanged: () => void;
}) {
  const [profile, setProfile] = useState<CreatorProfileFull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api.creator(creatorId);
    if (!res.ok || !res.data) {
      setError(`${res.status} · ${res.error ?? "could not load"}`);
      return;
    }
    setProfile(res.data);
    setError(null);
  }, [creatorId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const subscribe = async () => {
    setBusy(true);
    setNote(null);
    const res = await api.subscribe(creatorId);
    setBusy(false);
    if (!res.ok) {
      // 409 means it already exists — a state-sync problem, not an error.
      setNote(
        res.status === 409
          ? "already subscribed — refreshed"
          : `${res.status} · ${res.error}`,
      );
      await load();
      return;
    }
    setNote(`subscribed · ${res.data!.priceCredits} credits`);
    onWalletChanged();
    await load();
  };

  const startChat = async () => {
    const threadId = await sb.openThread(creatorId);
    if (threadId) {
      sb.startChatSession(creatorId);
      onClose();
    }
  };

  const blockCreator = async () => {
    const reason = prompt("Reason (optional)") ?? undefined;
    const res = await api.block(creatorId, reason);
    setNote(res.ok ? "blocked — they disappear from discovery" : (res.error ?? "failed"));
    if (res.ok) onClose();
  };

  const onUnlocked = async (updated: ContentItem) => {
    setProfile((p) =>
      p ? { ...p, content: p.content.map((c) => (c.id === updated.id ? updated : c)) } : p,
    );
    onWalletChanged();
  };

  if (error) {
    return (
      <Modal title="Creator" onClose={onClose}>
        <Note tone="alert">{error}</Note>
        <p className="mt-2 text-sm text-dim">
          A 404 here means the creator is not approved, or does not exist — the API
          deliberately does not distinguish them. A 403 means a block, in one direction or
          the other.
        </p>
      </Modal>
    );
  }

  if (!profile) {
    return (
      <Modal title="Creator" onClose={onClose}>
        <Empty>Loading…</Empty>
      </Modal>
    );
  }

  const v = profile.access;

  return (
    <Modal title={profile.displayName ?? profile.name ?? "Creator"} onClose={onClose} wide>
      <div className="space-y-4">
        {profile.coverPhotoUrl && (
          <MediaThumb url={profile.coverPhotoUrl} className="h-28 w-full" />
        )}

        <div className="flex items-start gap-4">
          <MediaThumb url={profile.profilePhotoUrl} className="h-20 w-20 shrink-0" label="—" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-semibold text-ink">
                {profile.displayName ?? profile.name}
              </span>
              <StatusDot state={profile.online ? "live" : "off"} />
              {profile.age !== null && <Badge>{profile.age}</Badge>}
              {profile.gender && <Badge>{profile.gender}</Badge>}
            </div>
            {profile.bio && <p className="mt-1 text-sm text-dim">{profile.bio}</p>}
            <div className="data mt-1 text-xs text-dim">
              {profile.stats.subscriberCount} subscribers · {profile.stats.contentCount} posts
            </div>
            {(profile.languages.length > 0 || profile.categories.length > 0) && (
              <div className="mt-2 flex flex-wrap gap-1">
                {[...profile.languages, ...profile.categories].map((t) => (
                  <Badge key={t}>{t}</Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Every action below is rendered straight from its verdict. */}
        <div className="flex flex-wrap gap-2">
          <VerdictButton
            verdict={v.audio}
            label="Audio"
            tone="ghost"
            onAllowed={() => {
              sb.initiate(creatorId, "audio");
              onClose();
            }}
            onSubscribe={subscribe}
          />
          <VerdictButton
            verdict={v.video}
            label="Video"
            onAllowed={() => {
              sb.initiate(creatorId, "video");
              onClose();
            }}
            onSubscribe={subscribe}
          />
          <VerdictButton
            verdict={v.chat}
            label="Chat"
            tone="amber"
            onAllowed={startChat}
            onSubscribe={subscribe}
          />
        </div>

        {!profile.online && (
          <Note tone="amber">
            Offline — a call needs a live socket on their side. Chat still works; they get it
            when they reconnect (there is no push yet).
          </Note>
        )}

        <div className="grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
          <div>
            <div className="eyebrow mb-1">Subscription</div>
            {profile.subscription ? (
              <Note tone="teal">
                active until {new Date(profile.subscription.expiresAt).toLocaleString()}
              </Note>
            ) : (
              <div className="flex items-center gap-2">
                <span className="data text-sm text-amber">
                  {profile.pricing.subscriptionWeekly === 0
                    ? "Free"
                    : `${profile.pricing.subscriptionWeekly} / week`}
                </span>
                <Btn tone="amber" onClick={subscribe} disabled={busy}>
                  Subscribe
                </Btn>
              </div>
            )}
          </div>
          <div className="sm:text-right">
            <div className="eyebrow mb-1">Safety</div>
            <Btn tone="ghost" onClick={blockCreator}>
              Block
            </Btn>
          </div>
        </div>

        {note && <Note tone="teal">{note}</Note>}

        {/* Verdict reasons, spelled out — this is the table the guide asks apps to build. */}
        <div className="grid gap-1 border-t border-line pt-3 sm:grid-cols-4">
          {(Object.keys(v) as Feature[]).map((f) => (
            <div key={f}>
              <div className="eyebrow mb-0.5">{f}</div>
              <div
                className={`data text-[11px] ${v[f].allowed ? "text-teal" : "text-amber"}`}
              >
                {v[f].allowed
                  ? `allowed${v[f].rate !== null ? ` · ${v[f].rate}/min` : ""}`
                  : (reasonCopy[v[f].reason ?? ""] ?? v[f].reason)}
              </div>
            </div>
          ))}
        </div>

        <Panel title={`Content · ${profile.content.length} recent`}>
          {profile.content.length === 0 ? (
            <Empty>Nothing published yet.</Empty>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {profile.content.map((c) => (
                <ContentCard key={c.id} item={c} onUnlocked={onUnlocked} />
              ))}
            </div>
          )}
        </Panel>
      </div>
    </Modal>
  );
}
