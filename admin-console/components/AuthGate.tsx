"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { DotPattern } from "./ui/dot-pattern";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { api } from "../lib/api";
import { DEFAULT_BASE, saveSession } from "../lib/session";
import type { SessionUser } from "../lib/types";

// The card is treated as a letterhead: a plate flush to the top edge carries
// the wordmark and the API host this station will authenticate against, so an
// operator can never sign into staging thinking it is production. In light
// mode the plate is ink on paper; in dark mode it recesses to the ground
// behind the card. Amber shows up in exactly one place on this page — the
// focus ring, straight off the --ring token.

const host = DEFAULT_BASE.replace(/^https?:\/\//, "");

export function AuthGate({ onAuthed }: { onAuthed: (user: SessionUser) => void }) {
  const [email, setEmail] = useState("admin@fidha.local");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const login = async () => {
    setBusy(true);
    setError(null);
    const res = await api.login({ email, password });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Sign-in failed");
      return;
    }
    if (res.data.user.role !== "admin") {
      setError("This account is not an admin.");
      return;
    }
    saveSession(res.data.token, res.data.user);
    onAuthed(res.data.user);
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-6">
      <DotPattern className="absolute inset-0 fill-foreground/[0.06] [mask-image:radial-gradient(600px_circle_at_center,white,transparent)]" />
      <div className="relative w-full max-w-[25rem] pb-[6vh]">
        <Card className="w-full gap-0 p-0 [--card-spacing:--spacing(5)]">
          <div className="flex items-baseline justify-between gap-4 bg-primary px-(--card-spacing) py-4 text-primary-foreground dark:border-b dark:bg-background dark:text-foreground">
            <span className="font-heading text-lg leading-none font-semibold tracking-tight">
              Fidha
            </span>
            <span className="truncate font-mono text-[0.6875rem] leading-none text-current/65">
              {host}
            </span>
          </div>

          <CardHeader className="pt-6">
            <CardTitle className="text-xl font-semibold tracking-tight">
              Admin console
            </CardTitle>
            <CardDescription className="leading-relaxed">
              Moderation, verification and platform stats.
            </CardDescription>
          </CardHeader>

          <CardContent className="flex flex-col gap-5 pt-6 pb-6">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="email" className="text-[0.8125rem] text-muted-foreground">
                Email
              </Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                className="h-10 px-3"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !busy && login()}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="password" className="text-[0.8125rem] text-muted-foreground">
                Password
              </Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                className="h-10 px-3"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !busy && login()}
              />
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm leading-snug text-destructive"
              >
                {error}
              </p>
            )}

            <Button
              className="mt-1 h-10 w-full"
              disabled={busy || !email || !password}
              onClick={login}
            >
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </CardContent>

          <CardFooter>
            <p className="text-[0.8125rem] leading-relaxed text-muted-foreground">
              Admin sign-in uses email and password. Creators and users sign in by phone
              and OTP.
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
