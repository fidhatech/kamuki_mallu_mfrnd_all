"use client";

import { useState } from "react";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { api } from "../lib/api";
import { saveSession } from "../lib/session";
import type { SessionUser } from "../lib/types";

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
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Fidha Admin</CardTitle>
          <CardDescription>
            Admin accounts sign in with email and password — there is no phone/OTP path for
            this role.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && login()}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !busy && login()}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button
            className="w-full"
            disabled={busy || !email || !password}
            onClick={login}
          >
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
