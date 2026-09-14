"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { clearSession } from "../lib/session";
import type { SessionUser, WalletTxn } from "../lib/types";
import { Btn, Eyebrow, Field, Panel } from "./ui";

export function LineRail({
  user,
  balance,
  onBalance,
  onSignOut,
  refreshNonce = 0,
}: {
  user: SessionUser;
  balance: number | null;
  onBalance: (n: number) => void;
  onSignOut: () => void;
  /** Bumped by the workspace whenever money moved outside a billing tick. */
  refreshNonce?: number;
}) {
  const [audio, setAudio] = useState("");
  const [video, setVideo] = useState("");
  const [rateAudio, setRateAudio] = useState<number | null>(null);
  const [rateVideo, setRateVideo] = useState<number | null>(null);
  const [topAmount, setTopAmount] = useState("500");
  const [ledger, setLedger] = useState<WalletTxn[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const isProvider = user.role === "service_provider";
  const hasWallet = user.role !== "admin";

  const refreshWallet = useCallback(async () => {
    const res = await api.wallet();
    if (res.ok && res.data) {
      onBalance(res.data.balance);
      setLedger(res.data.transactions);
    }
  }, [onBalance]);

  // Load balance + rates on mount; setState runs after the fetch resolves.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (hasWallet) refreshWallet();
    if (isProvider) {
      api.providers().then((res) => {
        const me = res.data?.providers.find((p) => p.id === user.id);
        if (me) {
          setRateAudio(me.ratePerMinuteAudio);
          setRateVideo(me.ratePerMinuteVideo);
          setAudio(String(me.ratePerMinuteAudio));
          setVideo(String(me.ratePerMinuteVideo));
        }
      });
    }
  }, [hasWallet, isProvider, user.id, refreshWallet, refreshNonce]);

  const saveRate = async () => {
    setNote(null);
    const res = await api.setRate({
      ratePerMinuteAudio: Number(audio),
      ratePerMinuteVideo: Number(video),
    });
    if (!res.ok) return setNote(res.error ?? "failed");
    setRateAudio(res.data!.ratePerMinuteAudio);
    setRateVideo(res.data!.ratePerMinuteVideo);
    setNote(
      `rates set · audio ${res.data!.ratePerMinuteAudio} · video ${res.data!.ratePerMinuteVideo}`,
    );
  };

  const topupSelf = async () => {
    setNote(null);
    const res = await api.seedTopup({
      // Phone is the identity now; admins have none and cannot hold a wallet anyway.
      ...(user.phone ? { phone: user.phone } : { email: user.email ?? undefined }),
      amount: Number(topAmount),
    });
    if (!res.ok) return setNote(res.error ?? "failed");
    await refreshWallet();
    setNote(`balance → ${res.data!.wallet.balance}`);
  };

  const signOut = () => {
    clearSession();
    onSignOut();
  };

  const roleTone =
    user.role === "service_provider"
      ? "text-teal"
      : user.role === "admin"
        ? "text-ink"
        : "text-amber";

  return (
    <div className="space-y-5">
      <Panel title="My line">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-lg font-semibold text-ink">{user.name}</div>
            <div className="data mt-0.5 text-xs text-dim">{user.phone ?? user.email}</div>
            <div className={`data mt-2 text-xs uppercase tracking-wider ${roleTone}`}>
              {user.role}
            </div>
          </div>
          <button
            onClick={signOut}
            className="data text-xs text-dim hover:text-alert"
          >
            sign out
          </button>
        </div>
      </Panel>

      {hasWallet && (
        <Panel
          title="Wallet"
          right={
            <button
              onClick={refreshWallet}
              className="data text-xs text-dim hover:text-ink"
            >
              refresh
            </button>
          }
        >
          <div className="mb-4 flex items-baseline gap-2">
            <span
              className={`data text-4xl ${balance === null ? "text-dim" : "text-ink"}`}
            >
              {balance === null ? "—" : balance.toLocaleString()}
            </span>
            <span className="eyebrow">credits</span>
          </div>

          <div className="mb-4 grid grid-cols-[1fr_auto] items-end gap-2">
            <Field
              label="Top up self"
              value={topAmount}
              inputMode="numeric"
              onChange={(e) => setTopAmount(e.target.value)}
            />
            <Btn tone="ghost" onClick={topupSelf}>
              Add
            </Btn>
          </div>

          {ledger.length > 0 && (
            <div>
              <Eyebrow>Recent ledger</Eyebrow>
              <ul className="mt-2 space-y-1">
                {ledger.slice(0, 6).map((t) => (
                  <li
                    key={t.id}
                    className="grid grid-cols-[1fr_auto] gap-2 text-xs"
                  >
                    <span className="data text-dim">{t.type}</span>
                    <span
                      className={`data ${t.amount < 0 ? "text-amber" : "text-teal"}`}
                    >
                      {t.amount > 0 ? "+" : ""}
                      {t.amount}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      )}

      {isProvider && (
        <Panel title="Rate card">
          <div className="mb-4 grid grid-cols-2 gap-4">
            <div>
              <div className="eyebrow mb-1">audio / min</div>
              <div className="data text-3xl text-teal">
                {rateAudio === null ? "—" : rateAudio}
              </div>
            </div>
            <div>
              <div className="eyebrow mb-1">video / min</div>
              <div className="data text-3xl text-teal">
                {rateVideo === null ? "—" : rateVideo}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Set audio"
              value={audio}
              inputMode="numeric"
              onChange={(e) => setAudio(e.target.value)}
            />
            <Field
              label="Set video"
              value={video}
              inputMode="numeric"
              onChange={(e) => setVideo(e.target.value)}
            />
          </div>
          <Btn tone="teal" onClick={saveRate} className="mt-3 w-full">
            Set rates
          </Btn>
        </Panel>
      )}

      {note && <p className="data px-1 text-xs text-teal">{note}</p>}

      <div className="px-1">
        <Eyebrow>Tip</Eyebrow>
        <p className="mt-1 text-[11px] leading-relaxed text-dim">
          Providers must keep this tab open to appear{" "}
          <span className="text-teal">online</span> in the directory — presence
          is the live socket connection.
        </p>
      </div>
    </div>
  );
}
