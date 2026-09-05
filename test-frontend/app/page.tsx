"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "../components/AuthGate";
import { EventLog } from "../components/EventLog";
import { LineRail } from "../components/LineRail";
import { TopBar } from "../components/TopBar";
import { Workspace } from "../components/Workspace";
import { clearSession, getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";
import { useSwitchboard } from "../lib/useSwitchboard";

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  // Manual balance is set by top-ups / sign-out; live billing ticks override it.
  const [manualBalance, setManualBalance] = useState<number | null>(null);

  useEffect(() => {
    // SSR-safe one-time read of the per-tab session on mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser());
    setReady(true);
  }, []);

  const sb = useSwitchboard(user);
  const balance = sb.liveBalance ?? manualBalance;
  // Bumped whenever money moves outside a billing tick (top-up, subscribe, unlock) so the
  // rail re-reads the wallet rather than drifting.
  const [walletNonce, setWalletNonce] = useState(0);

  if (!ready) {
    return <div className="min-h-screen bg-bg" />;
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-bg">
      <div className="console-grid pointer-events-none absolute inset-0" />
      <div className="relative flex min-h-screen flex-col">
        <TopBar
          socket={
            user ? { connected: sb.connected, error: sb.socketError } : undefined
          }
          identity={
            user
              ? {
                  name: user.name,
                  onSignOut: () => {
                    clearSession();
                    setUser(null);
                    setManualBalance(null);
                  },
                }
              : undefined
          }
        />

        {!user ? (
          <main className="flex-1">
            <AuthGate onAuthed={setUser} />
          </main>
        ) : (
          <main className="flex-1 p-4 sm:p-5">
            <div className="grid h-full gap-4 sm:gap-5 lg:grid-cols-[300px_minmax(0,1fr)_360px]">
              {/* Workspace leads on mobile; the rail sits left on desktop. */}
              <div className="order-1 lg:order-2 lg:col-start-2">
                <Workspace
                  user={user}
                  sb={sb}
                  balance={balance}
                  onWalletChanged={() => setWalletNonce((n) => n + 1)}
                />
              </div>
              <div className="order-2 lg:order-1 lg:col-start-1 lg:row-start-1">
                <LineRail
                  user={user}
                  balance={balance}
                  refreshNonce={walletNonce}
                  onBalance={setManualBalance}
                  onSignOut={() => {
                    setUser(null);
                    setManualBalance(null);
                  }}
                />
              </div>
              <div className="order-3 min-h-[440px] lg:order-3 lg:col-start-3 lg:row-start-1 lg:h-[calc(100vh-116px)] lg:min-h-0">
                <EventLog log={sb.log} onClear={sb.clearLog} />
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}
