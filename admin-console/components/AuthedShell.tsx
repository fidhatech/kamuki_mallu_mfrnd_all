"use client";

import { useEffect, useState } from "react";
import { AppShell } from "./AppShell";
import { AuthGate } from "./AuthGate";
import { clearSession, getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";

/** Every authenticated route wraps its content in this: the auth check plus the sidebar
 * shell, in one place, so each page file only has to write its own content. */
export function AuthedShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser());
    setReady(true);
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
