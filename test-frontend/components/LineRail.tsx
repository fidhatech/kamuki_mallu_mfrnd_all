"use client";

import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { clearSession } from "../lib/session";
import type { SessionUser } from "../lib/types";
import { Btn, Eyebrow, Field, Panel } from "./ui";

export function LineRail({
  user,
  balance,
  onBalance,
  onSignOut,
}: {
  user: SessionUser;
  balance: number | null;
  onBalance: (n: number) => void;
  onSignOut: () => void;
}) {
  const [rate, setRate] = useState<number | null>(null);
  const [rateInput, setRateInput] = useState("");
  const [topAmount, setTopAmount] = useState("500");
  const [note, setNote] = useState<string | null>(null);

  const isProvider = user.role === "service_provider";

  // Read our own current rate off the provider directory (no dedicated GET).
  useEffect(() => {
    if (!isProvider) return;
    api.providers().then((res) => {
      const me = res.data?.providers.find((p) => p.id === user.id);
      if (me) {
        setRate(me.ratePerMinute);
        setRateInput(String(me.ratePerMinute));
      }
    });
  }, [isProvider, user.id]);

  const saveRate = async () => {
    setNote(null);
    const res = await api.setRate(Number(rateInput));
    if (!res.ok) return setNote(res.error ?? "failed");
    setRate(res.data!.ratePerMinute);
    setNote(`rate set to ${res.data!.ratePerMinute}/min`);
  };

  const topupSelf = async () => {
    setNote(null);
    const res = await api.seedTopup({
      email: user.email,
      amount: Number(topAmount),
    });
    if (!res.ok) return setNote(res.error ?? "failed");
    onBalance(res.data!.wallet.balance);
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
            <div className="data mt-0.5 text-xs text-dim">{user.email}</div>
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

      <Panel title="Wallet">
        <div className="mb-1 flex items-baseline gap-2">
          <span
            className={`data text-4xl ${balance === null ? "text-dim" : "text-ink"}`}
          >
            {balance === null ? "—" : balance.toLocaleString()}
          </span>
          <span className="eyebrow">credits</span>
        </div>
        <p className="mb-4 text-[11px] leading-relaxed text-dim">
          No balance-read endpoint exists yet — this updates from billing ticks
          during a call and from top-ups.
        </p>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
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
      </Panel>

      {isProvider && (
        <Panel title="Rate card">
          <div className="mb-4 flex items-baseline gap-2">
            <span className="data text-3xl text-teal">
              {rate === null ? "—" : rate}
            </span>
            <span className="eyebrow">credits / min</span>
          </div>
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field
              label="Set rate / min"
              value={rateInput}
              inputMode="numeric"
              onChange={(e) => setRateInput(e.target.value)}
            />
            <Btn tone="teal" onClick={saveRate}>
              Set
            </Btn>
          </div>
        </Panel>
      )}

      {note && (
        <p className="data px-1 text-xs text-teal">{note}</p>
      )}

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
