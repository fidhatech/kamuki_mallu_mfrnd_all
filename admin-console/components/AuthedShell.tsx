"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { AppShell } from "./AppShell";
import { AuthGate } from "./AuthGate";
import { api } from "../lib/api";
import { cacheClear } from "../lib/pageCache";
import type { SessionUser } from "../lib/types";

/** Every authenticated route wraps its content in this: the auth check plus the sidebar
 * shell, in one place, so each page file only has to write its own content.
 *
 * The session is checked against GET /api/auth/me on mount — the cookie can expire between
 * page loads, and without this check every list page's own loader fails silently (res.ok is
 * false, so nothing renders) and reads as "the platform is empty" rather than "you're signed
 * out". */
export function AuthedShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  // The session lives in an HttpOnly cookie page script can't see, so "am I signed in?" is
  // always a question for the backend.
  useEffect(() => {
    // Tokens from before the cookie session lived in page-readable storage; don't leave them there.
    try {
      for (const key of ["fidha.token", "fidha.user"]) sessionStorage.removeItem(key);
      localStorage.removeItem("fidha.baseUrl");
    } catch {}
    api.me().then((res) => {
      if (res.ok && res.data) setUser(res.data.user);
      else cacheClear();
      setReady(true);
    });
  }, []);

  const signOut = async () => {
    await api.logout();
    cacheClear();
    setUser(null);
  };

  if (!ready) return null;

  // Signing in (or out) is the one hand-off between two whole screens: the gate lifts away and
  // the console settles in underneath, instead of one hard-cutting to the other.
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait" initial={false}>
        {!user ? (
          <motion.div
            key="gate"
            exit={{ opacity: 0, scale: 0.985, filter: "blur(6px)" }}
            transition={{ duration: 0.35, ease: [0.4, 0, 0.2, 1] }}
          >
            <AuthGate onAuthed={setUser} />
          </motion.div>
        ) : (
          <motion.div
            key="shell"
            initial={{ opacity: 0, y: 12, filter: "blur(6px)" }}
            // A lingering transform or filter would make this div the containing block for every
            // position:fixed child (the sidebar, the floating bulk bars), so both are cleared at the end.
            animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { transform: "none", filter: "none" } }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          >
            <AppShell
              user={user}
              onSignOut={signOut}
            >
              {children}
            </AppShell>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
