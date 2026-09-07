"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "../components/AuthGate";
import { getUser } from "../lib/session";
import type { SessionUser } from "../lib/types";

export default function Home() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUser(getUser());
    setReady(true);
  }, []);

  if (!ready) return null;
  if (!user) return <AuthGate onAuthed={setUser} />;
  return <main className="p-8">Signed in as {user.name}. Dashboard comes in Task 6.</main>;
}
