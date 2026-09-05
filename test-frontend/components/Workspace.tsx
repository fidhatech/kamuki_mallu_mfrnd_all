"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import type { Provider, SessionUser } from "../lib/types";
import type { Switchboard } from "../lib/useSwitchboard";
import { Btn, Eyebrow, Panel, StatusDot, Tabs } from "./ui";
import { ChatPanel } from "./panels/ChatPanel";
import { ContentPanel } from "./panels/ContentPanel";
import { DiscoverPanel } from "./panels/DiscoverPanel";
import { EarningsPanel } from "./panels/EarningsPanel";
import { FeedPanel } from "./panels/FeedPanel";
import { ModerationPanel } from "./panels/ModerationPanel";
import { ProfilePanel } from "./panels/ProfilePanel";
import { WalletPanel } from "./panels/WalletPanel";

const TABS: Record<SessionUser["role"], { id: string; label: string }[]> = {
  user: [
    { id: "discover", label: "Discover" },
    { id: "feed", label: "Feed" },
    { id: "chat", label: "Chat" },
    { id: "wallet", label: "Wallet" },
    { id: "lines", label: "Lines" },
  ],
  service_provider: [
    { id: "profile", label: "Profile" },
    { id: "content", label: "Content" },
    { id: "chat", label: "Chat" },
    { id: "earnings", label: "Earnings" },
    { id: "lines", label: "Lines" },
  ],
  admin: [{ id: "moderation", label: "Moderation" }],
};

export function Workspace({
  user,
  sb,
  balance,
  onWalletChanged,
}: {
  user: SessionUser;
  sb: Switchboard;
  balance: number | null;
  onWalletChanged: () => void;
}) {
  const { call } = sb;
  const tabs = TABS[user.role];
  const [tab, setTab] = useState(tabs[0].id);

  // A live call takes the whole workspace, whatever tab you were on — it is the one thing
  // that must never be a background activity.
  if (call.status === "incoming") return <Incoming sb={sb} />;
  if (call.status === "ringing") return <Dialing sb={sb} />;
  if (call.status === "ongoing")
    return <ActiveCall sb={sb} balance={balance} />;
  if (call.status === "ended") return <Ended sb={sb} />;

  const unread = sb.threads.reduce((n, t) => n + t.unreadCount, 0);

  return (
    <div className="space-y-4">
      <Tabs
        tabs={tabs.map((t) => (t.id === "chat" ? { ...t, badge: unread } : t))}
        active={tab}
        onSelect={setTab}
      />

      {tab === "discover" && (
        <DiscoverPanel user={user} sb={sb} onWalletChanged={onWalletChanged} />
      )}
      {tab === "feed" && <FeedPanel onWalletChanged={onWalletChanged} />}
      {tab === "chat" && <ChatPanel user={user} sb={sb} />}
      {tab === "wallet" && <WalletPanel onWalletChanged={onWalletChanged} />}
      {tab === "profile" && <ProfilePanel onRefreshUser={onWalletChanged} />}
      {tab === "content" && <ContentPanel user={user} />}
      {tab === "earnings" && <EarningsPanel />}
      {tab === "moderation" && <ModerationPanel />}
      {tab === "lines" && <Directory user={user} sb={sb} />}
    </div>
  );
}

/* ---------- Directory + dialer ---------- */

function Directory({ user, sb }: { user: SessionUser; sb: Switchboard }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await api.providers();
    setProviders(res.data?.providers ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // Poll the directory for live presence; setState runs after the fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  const callable = providers.filter((p) => p.id !== user.id);

  return (
    <Panel
      title="Provider directory · legacy /api/providers"
      right={
        <button
          onClick={load}
          className="data text-xs text-dim hover:text-ink"
        >
          refresh
        </button>
      }
    >
      {loading ? (
        <p className="text-sm text-dim">Loading lines…</p>
      ) : callable.length === 0 ? (
        <p className="text-sm text-dim">
          No approved providers. This is the legacy directory — it now hides unapproved
          creators like every other public surface. Seed a{" "}
          <span className="text-teal">service_provider</span>, get them approved, and sign in
          as them in another tab; they show <span className="text-teal">online</span> once
          their socket connects. <span className="text-amber">Discover</span> is the richer
          replacement.
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {callable.map((p) => (
            <li
              key={p.id}
              className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                <StatusDot state={p.online ? "live" : "off"} />
                <div>
                  <div className="text-sm font-medium text-ink">{p.name}</div>
                  <div className="data text-xs text-dim">
                    {p.online ? "online" : "offline"} · audio{" "}
                    <span className="text-teal">{p.ratePerMinuteAudio}</span> ·
                    video <span className="text-teal">{p.ratePerMinuteVideo}</span>
                    /min
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <Btn
                  tone="ghost"
                  disabled={!p.online}
                  onClick={() => sb.initiate(p.id, "audio")}
                  className="flex-1 sm:flex-none"
                >
                  Audio · {p.ratePerMinuteAudio}
                </Btn>
                <Btn
                  tone="teal"
                  disabled={!p.online}
                  onClick={() => sb.initiate(p.id, "video")}
                  className="flex-1 sm:flex-none"
                >
                  Video · {p.ratePerMinuteVideo}
                </Btn>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- Outgoing ringing ---------- */

function Dialing({ sb }: { sb: Switchboard }) {
  return (
    <Panel title="Placing call">
      <div className="flex flex-col items-center gap-5 py-8 text-center">
        <div className="flex items-center gap-2">
          <StatusDot state="live" />
          <span className="data text-sm text-ink">
            ringing · {sb.call.callType}
          </span>
        </div>
        <p className="max-w-xs text-sm text-dim">
          Waiting for the provider to accept. Auto-cancels as{" "}
          <span className="text-amber">missed</span> after 30s.
        </p>
        <Btn tone="alert" onClick={sb.hangUp}>
          Cancel
        </Btn>
      </div>
    </Panel>
  );
}

/* ---------- Incoming (provider) ---------- */

function Incoming({ sb }: { sb: Switchboard }) {
  return (
    <Panel title="Incoming call">
      <div className="flex flex-col items-center gap-5 py-8 text-center">
        <div className="text-2xl font-semibold text-ink">
          {sb.call.peerName}
        </div>
        <div className="data text-sm text-amber">
          {sb.call.callType} call · tap accept to start billing
        </div>
        <div className="flex gap-3">
          <Btn tone="alert" onClick={sb.reject}>
            Reject
          </Btn>
          <Btn tone="teal" onClick={sb.accept}>
            Accept
          </Btn>
        </div>
      </div>
    </Panel>
  );
}

/* ---------- Active call + billing meter (signature) ---------- */

function ActiveCall({
  sb,
  balance,
}: {
  sb: Switchboard;
  balance: number | null;
}) {
  const localRef = useRef<HTMLVideoElement>(null);
  const remoteRef = useRef<HTMLVideoElement>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (localRef.current && sb.localStream) {
      localRef.current.srcObject = sb.localStream;
    }
  }, [sb.localStream]);

  useEffect(() => {
    if (remoteRef.current && sb.remoteStream) {
      remoteRef.current.srcObject = sb.remoteStream;
    }
  }, [sb.remoteStream]);

  useEffect(() => {
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const isVideo = sb.call.callType === "video";
  const hasLocalVideo = !!sb.localStream?.getVideoTracks().length;
  const secWithinMinute = elapsed % 60;
  const shownBalance = sb.liveBalance ?? balance;
  const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const ss = String(elapsed % 60).padStart(2, "0");

  return (
    <div className="space-y-5">
      <BillingMeter
        minutesBilled={sb.minutesBilled}
        balance={shownBalance}
        lastTickAt={sb.lastTickAt}
        secWithinMinute={secWithinMinute}
        role={sb.call.role}
      />

      <Panel
        title={`On the line · ${sb.call.callType}`}
        right={<span className="data text-xs text-dim">{mm}:{ss}</span>}
      >
        <div
          className={`grid gap-3 ${isVideo ? "sm:grid-cols-2" : "grid-cols-1"}`}
        >
          <div className="relative">
            <video
              ref={remoteRef}
              autoPlay
              playsInline
              className="aspect-video w-full bg-panel-2 object-cover"
              style={{ borderRadius: 3 }}
            />
            <span className="eyebrow absolute left-2 top-2 bg-bg/70 px-1.5 py-0.5">
              {sb.call.peerName ?? "peer"}
            </span>
            {!isVideo && (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="data text-xs text-dim">audio only</span>
              </div>
            )}
          </div>
          {isVideo && (
            <div className="relative">
              <video
                ref={localRef}
                autoPlay
                playsInline
                muted
                className="aspect-video w-full bg-panel-2 object-cover"
                style={{ borderRadius: 3 }}
              />
              <span className="eyebrow absolute left-2 top-2 bg-bg/70 px-1.5 py-0.5">
                you
              </span>
              {!hasLocalVideo && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="data text-xs text-dim">
                    no camera · audio only
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <Btn tone="alert" onClick={sb.hangUp}>
            Hang up
          </Btn>
        </div>
      </Panel>
    </div>
  );
}

function BillingMeter({
  minutesBilled,
  balance,
  lastTickAt,
  secWithinMinute,
  role,
}: {
  minutesBilled: number;
  balance: number | null;
  lastTickAt: number;
  secWithinMinute: number;
  role: "caller" | "provider" | null;
}) {
  // The debit meter is amber (money out) for the caller; the provider is
  // watching money arrive, so their balance figure is framed with teal.
  const debitTone = role === "provider" ? "text-teal" : "text-amber";
  return (
    <div
      className="border border-line bg-panel px-5 py-4"
      style={{ borderRadius: 3 }}
    >
      <div className="flex items-center justify-between">
        <Eyebrow>Billing meter</Eyebrow>
        <span className="data text-[11px] text-dim">
          {role === "provider" ? "earning / min" : "charged / min"}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-6">
        <div>
          <div className="eyebrow mb-1">Minutes billed</div>
          <div
            key={lastTickAt}
            className={`data meter-flash text-4xl sm:text-5xl ${debitTone}`}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {String(minutesBilled).padStart(2, "0")}
          </div>
        </div>
        <div>
          <div className="eyebrow mb-1">
            {role === "provider" ? "Caller balance" : "Line balance"}
          </div>
          <div className="data text-4xl text-ink sm:text-5xl">
            {balance === null ? "—" : balance.toLocaleString()}
          </div>
        </div>
      </div>
      <div className="mt-4">
        <div className="mb-1 flex justify-between">
          <span className="eyebrow">est. next tick</span>
          <span className="data text-[11px] text-dim">{secWithinMinute}s / 60s</span>
        </div>
        <div
          className="h-1 w-full overflow-hidden bg-panel-2"
          style={{ borderRadius: 3 }}
        >
          <div
            className="h-full bg-amber transition-[width] duration-1000 ease-linear"
            style={{ width: `${(secWithinMinute / 60) * 100}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/* ---------- Ended summary ---------- */

function Ended({ sb }: { sb: Switchboard }) {
  const reason = sb.call.endReason;
  const bad = reason === "insufficient_balance";
  return (
    <Panel title="Call ended">
      <div className="flex flex-col items-center gap-4 py-8 text-center">
        <div
          className={`data text-sm uppercase tracking-wider ${
            bad ? "text-alert" : "text-dim"
          }`}
        >
          {reason ? reason.replace(/_/g, " ") : "ended"}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="data text-4xl text-amber">
            {String(sb.minutesBilled).padStart(2, "0")}
          </span>
          <span className="eyebrow">minutes billed</span>
        </div>
        {bad && (
          <p className="max-w-xs text-xs text-dim">
            The caller could not afford the next minute, so the server force-ended
            the call. Top up and try again.
          </p>
        )}
        <Btn tone="ghost" onClick={sb.hangUp}>
          Back to directory
        </Btn>
      </div>
    </Panel>
  );
}
