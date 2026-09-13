"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AuthedShell } from "../components/AuthedShell";
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card";
import { Skeleton } from "../components/ui/skeleton";
import { api } from "../lib/api";
import type { PlatformStats } from "../lib/types";

const STAT_TILES: { key: string; label: string; read: (s: PlatformStats) => number }[] = [
  { key: "users", label: "Users", read: (s) => s.users },
  { key: "creators", label: "Creators", read: (s) => s.creators },
  { key: "live", label: "Live", read: (s) => s.liveCreators },
  { key: "suspended", label: "Suspended", read: (s) => s.suspendedCreators },
  { key: "posts", label: "Posts", read: (s) => s.content.total },
  { key: "takenDown", label: "Taken down", read: (s) => s.content.takenDown },
  { key: "activeSubs", label: "Active subscriptions", read: (s) => s.activeSubscriptions },
  { key: "calls", label: "Calls", read: (s) => s.calls },
  { key: "chatSessions", label: "Chat sessions", read: (s) => s.chatSessions },
  { key: "credits", label: "Credits in circulation", read: (s) => s.creditsInCirculation },
  { key: "earnCalls", label: "Earned · calls", read: (s) => s.creatorEarnings.calls },
  { key: "earnChat", label: "Earned · chat", read: (s) => s.creatorEarnings.chat },
  { key: "earnContent", label: "Earned · content", read: (s) => s.creatorEarnings.content },
  { key: "earnSubs", label: "Earned · subscriptions", read: (s) => s.creatorEarnings.subscriptions },
];

function Dashboard() {
  const [stats, setStats] = useState<PlatformStats | null>(null);

  const load = useCallback(async () => {
    const res = await api.stats();
    if (res.ok && res.data) {
      setStats(res.data);
    } else if (!res.ok) {
      toast.error(res.error ?? "Failed to load platform stats");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {STAT_TILES.map((tile) => (
        <Card key={tile.key} size="sm">
          <CardHeader>
            <CardTitle className="text-xs font-normal tracking-wide text-muted-foreground uppercase">
              {tile.label}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {stats ? (
              <span className="font-mono text-2xl font-semibold tabular-nums">
                {tile.read(stats).toLocaleString()}
              </span>
            ) : (
              <Skeleton className="h-8 w-20" />
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export default function Home() {
  return (
    <AuthedShell>
      <Dashboard />
    </AuthedShell>
  );
}
