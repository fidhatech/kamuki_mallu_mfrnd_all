"use client";

import { useEffect, useState } from "react";
import { AppShell } from "./AppShell";
import { AuthGate } from "./AuthGate";
import { api } from "../lib/api";
import { clearSession, getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";

/** Every authenticated route wraps its content in this: the auth check plus the sidebar
 * shell, in one place, so each page file only has to write its own content.
 *
 * A stored session is re-validated against GET /api/auth/me on mount — a token can expire
 * or be revoked between page loads, and without this check every list page's own loader
 * fails silently (res.ok is false, so nothing renders) and reads as "the platform is
 * empty" rather than "you're signed out". */
export function AuthedShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = getUser();
    if (!stored) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReady(true);
      return;
    }
    setUser(stored);
    api.me().then((res) => {
      if (!res.ok) {
        clearSession();
        setUser(null);
      }
      setReady(true);
    });
  }, []);

  if (!ready) return null;
  if (!user) return <AuthGate onAuthed={setUser} />;

  return (
    <AppShell
      user={user}
      onSignOut={() => {
        clearSession();
        setUser(null);
      }}
    >
      {children}
    </AppShell>
  );
}
