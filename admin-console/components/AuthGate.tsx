"use client";

import { useState } from "react";
import Image from "next/image";
import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { Button } from "./ui/button";
import { BlurFade } from "./ui/blur-fade";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Particles } from "./ui/particles";
import { Ripple } from "./ui/ripple";
import { api } from "../lib/api";
import { API_TARGET } from "../lib/session";
import { cn } from "../lib/utils";
import type { ApiResult } from "../lib/api";
import type { SessionUser } from "../lib/types";

interface SignInError {
  title: string;
  message: string;
  /** Which field the problem is in, so it can be outlined and focused. */
  field?: "email" | "password";
}

/** Turns a failed sign-in into what went wrong and what to do about it. The backend sends an
 * exact message and a code for every refusal; the cases it can't speak to (it never answered,
 * or it crashed) are worked out here from the response itself. */
function explain(res: ApiResult<unknown>): SignInError {
  const message = res.error ?? "";
  switch (res.code) {
    case "MISSING_FIELDS":
      return { title: "Something's missing", message, field: message.includes("password") && !message.includes("email") ? "password" : "email" };
    case "NO_ACCOUNT":
      return { title: "No account with that email", message, field: "email" };
    case "NOT_ADMIN":
      return { title: "Not an admin account", message, field: "email" };
    case "NO_PASSWORD":
      return { title: "No password on this account", message, field: "email" };
    case "WRONG_PASSWORD":
      return { title: "Wrong password", message, field: "password" };
    case "TOO_MANY_ATTEMPTS":
      return { title: "Sign-in paused", message };
  }
  const host = API_TARGET.replace(/^https?:\/\//, "");
  if (res.status === 0) {
    return {
      title: "Can't reach the server",
      message: "No response from the console's own server. Check your internet connection, or that the console is still running.",
    };
  }
  if (res.status >= 500 && !res.code && (res.error === "Internal Server Error" || !res.error)) {
    return {
      title: "Can't reach the API",
      message: `The console couldn't get an answer from ${host}. Check that the backend is running and that NEXT_PUBLIC_API_BASE_URL points at it, then restart the console.`,
    };
  }
  if (res.status >= 500) {
    return {
      title: "The server hit an error",
      message: `${host} answered with ${res.status}${message ? ` (${message})` : ""}. Try again in a moment; if it keeps happening, check the backend logs.`,
    };
  }
  if (res.status === 404) {
    return { title: "Sign-in isn't available here", message: `${host} has no sign-in endpoint. It may be the wrong server address.` };
  }
  // An older backend without codes still sends a message; show it as-is rather than guess.
  return { title: "Couldn't sign in", message: message || `The server refused the sign-in (${res.status}).` };
}

// Split sign-in. The brand panel is the one loud thing on the page: the emblem sits on a paper
// disc (the logo's own colours, untouched) with a slow heartbeat ripple behind it and jasmine-pale
// petals drifting up. The form side stays quiet — one staggered fade on load, then nothing moves.
// Ripple circles read --foreground, so the panel redefines it to white locally.

export function AuthGate({ onAuthed }: { onAuthed: (user: SessionUser) => void }) {
  const [email, setEmail] = useState("admin@fidha.local");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const [capsLock, setCapsLock] = useState(false);

  const login = async () => {
    setBusy(true);
    setError(null);
    const res = await api.login({ email, password });
    setBusy(false);
    if (!res.ok || !res.data) {
      const explained = explain(res);
      setError(explained);
      if (explained.field) document.getElementById(explained.field)?.focus();
      return;
    }
    if (res.data.user.role !== "admin") {
      setError({ title: "Not an admin account", message: "This account can't use the admin console.", field: "email" });
      return;
    }
    onAuthed(res.data.user);
  };

  const canSubmit = !busy && !!email && !!password;

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1.1fr_1fr]">
      <aside
        className="relative hidden overflow-hidden bg-[radial-gradient(120%_90%_at_50%_42%,oklch(0.58_0.215_13),oklch(0.36_0.14_8)_55%,oklch(0.17_0.03_345))] text-white [--foreground:oklch(1_0_0)] lg:flex lg:flex-col lg:items-center lg:justify-center motion-reduce:[&_.animate-ripple]:animate-none"
        aria-hidden
      >
        <Particles className="absolute inset-0 motion-reduce:hidden" quantity={70} ease={70} size={0.6} color="#ffd6e2" vy={-0.12} />

        <div className="relative flex flex-col items-center">
          {/* The ripple is anchored to the disc, not the panel — the name and tagline below
           * push the disc above the panel's centre, and the rings must share its centre. */}
          <div className="relative size-52">
            <Ripple
              mainCircleSize={260}
              mainCircleOpacity={0.2}
              numCircles={7}
              className="inset-auto top-1/2 left-1/2 size-[1000px] -translate-x-1/2 -translate-y-1/2 mask-[radial-gradient(circle_at_center,white_20%,transparent_62%)]"
            />
            <div className="relative flex size-full items-center justify-center rounded-full bg-white shadow-[0_30px_80px_-20px_oklch(0.2_0.1_10/0.7)] ring-8 ring-white/15">
              <Image src="/brand/mark-light.png" alt="" width={168} height={168} priority className="size-40" />
            </div>
          </div>
          <p className="mt-10 font-heading text-4xl font-semibold tracking-tight">Mallu Frnd</p>
          <p className="mt-2 text-base text-white/75">Moderation, payouts and platform health.</p>
        </div>
      </aside>

      <main className="relative flex items-center justify-center px-6 py-12 sm:px-10">
        <div className="w-full max-w-sm">
          <BlurFade delay={0.05}>
            <div className="flex items-center gap-3 lg:hidden">
              <Image src="/brand/mark-light.png" alt="" width={48} height={48} className="size-12 dark:hidden" />
              <Image src="/brand/mark-dark.png" alt="" width={48} height={48} className="hidden size-12 dark:block" />
              <span className="font-heading text-xl font-semibold tracking-tight">Mallu Frnd</span>
            </div>
            <h1 className="mt-8 font-heading text-3xl font-semibold tracking-tight text-balance lg:mt-0">
              Sign in to the admin console
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              For the team running Mallu Frnd. Creators and users sign in on the app with their phone number.
            </p>
          </BlurFade>

          <form
            className="mt-8 flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) login();
            }}
          >
            <BlurFade delay={0.15} className="flex flex-col gap-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="username"
                className="h-11 px-3.5"
                value={email}
                aria-invalid={error?.field === "email" || undefined}
                aria-describedby={error ? "signin-error" : undefined}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error?.field === "email") setError(null);
                }}
              />
            </BlurFade>

            <BlurFade delay={0.22} className="flex flex-col gap-1.5">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="h-11 pr-11 pl-3.5"
                  value={password}
                  aria-invalid={error?.field === "password" || undefined}
                  aria-describedby={cn(error && "signin-error", capsLock && "caps-hint") || undefined}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error?.field === "password") setError(null);
                  }}
                  onKeyUp={(e) => setCapsLock(e.getModifierState("CapsLock"))}
                  onKeyDown={(e) => setCapsLock(e.getModifierState("CapsLock"))}
                  onBlur={() => setCapsLock(false)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-1 my-auto flex size-9 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              {capsLock && (
                <p id="caps-hint" className="text-xs text-muted-foreground">
                  Caps Lock is on.
                </p>
              )}
            </BlurFade>

            {error && (
              <div
                id="signin-error"
                role="alert"
                key={error.title + error.message}
                className="flex animate-in gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm fade-in slide-in-from-top-1"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                <div className="min-w-0">
                  <p className="font-medium text-destructive">{error.title}</p>
                  <p className="mt-0.5 leading-snug break-words text-foreground/80">{error.message}</p>
                </div>
              </div>
            )}

            <BlurFade delay={0.29}>
              <Button type="submit" className="mt-1 h-11 w-full text-sm" disabled={!canSubmit}>
                {busy ? "Signing in…" : "Sign in"}
              </Button>
            </BlurFade>
          </form>
        </div>
      </main>
    </div>
  );
}
