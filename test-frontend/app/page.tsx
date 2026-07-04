"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "../components/AuthGate";
import { EventLog } from "../components/EventLog";
import { LineRail } from "../components/LineRail";
import { TopBar } from "../components/TopBar";
import { Workspace } from "../components/Workspace";
import { getUser } from "../lib/session";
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
        />

        {!user ? (
          <main className="flex-1">
            <AuthGate onAuthed={setUser} />
          </main>
        ) : (
          <main className="flex-1 p-5">
            <div className="grid h-full gap-5 lg:grid-cols-[300px_minmax(0,1fr)_360px]">
              <div>
                <LineRail
                  user={user}
                  balance={balance}
                  onBalance={setManualBalance}
                  onSignOut={() => {
                    setUser(null);
                    setManualBalance(null);
                  }}
                />
              </div>
              <div>
                <Workspace user={user} sb={sb} balance={balance} />
              </div>
              <div className="min-h-[520px] lg:h-[calc(100vh-116px)]">
                <EventLog log={sb.log} onClear={sb.clearLog} />
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}
