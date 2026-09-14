"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { saveSession } from "../lib/session";
import type { OtpChannel, Role, SessionUser } from "../lib/types";
import { Btn, Eyebrow, Field, Panel, SelectField } from "./ui";

type Note = { tone: "ok" | "err"; text: string } | null;

// phone → code → (name/role if the number is new)
type Step = "phone" | "code" | "profile";

export function AuthGate({ onAuthed }: { onAuthed: (u: SessionUser) => void }) {
  // Admins are the mirror image of everyone else: email + password, no phone. Moderation is
  // a required step in any end-to-end run — nothing a creator uploads is visible to users
  // until an admin approves it — so the console needs a way in.
  const [mode, setMode] = useState<"otp" | "admin">("otp");
  const [adminEmail, setAdminEmail] = useState("admin@fidha.local");
  const [adminPassword, setAdminPassword] = useState("");
  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [signupToken, setSignupToken] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [channels, setChannels] = useState<OtpChannel[]>([]);
  const [cooldown, setCooldown] = useState(0);
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Ask the server which channels exist rather than hardcoding a WhatsApp button that
  // would 400 — WhatsApp stays hidden until a WABA and template are actually configured.
  useEffect(() => {
    api.otpChannels().then((res) => {
      if (res.ok && res.data) setChannels(res.data.channels);
    });
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    timer.current = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [cooldown]);

  const reset = () => {
    setStep("phone");
    setCode("");
    setChallengeId("");
    setSignupToken("");
    setCooldown(0);
    setNote(null);
  };

  const sendOtp = async (channel?: string) => {
    setBusy(true);
    setNote(null);
    const res = await api.requestOtp({ phone, ...(channel ? { channel } : {}) });
    setBusy(false);

    if (!res.ok || !res.data) {
      setNote({ tone: "err", text: res.error ?? "could not send code" });
      return;
    }

    setChallengeId(res.data.challengeId);
    setCooldown(res.data.resendAvailableInSeconds);
    setStep("code");
    setNote({
      tone: "ok",
      text: res.data.channel
        ? `code sent to ${res.data.phone} via ${res.data.channel}`
        : `${res.data.phone} is a bypass number — enter its fixed code`,
    });
  };

  const resend = async (channel: string) => {
    setBusy(true);
    setNote(null);
    const res = await api.resendOtp({ challengeId, channel });
    setBusy(false);

    if (!res.ok) {
      setNote({ tone: "err", text: res.error ?? "resend failed" });
      return;
    }
    setCooldown(60);
    setNote({
      tone: "ok",
      text: res.data?.delivered
        ? `same code re-sent via ${res.data.channel}`
        : "nothing to resend for a bypass number",
    });
  };

  const verify = async () => {
    setBusy(true);
    setNote(null);
    const res = await api.verifyOtp({ challengeId, code: code.trim() });
    setBusy(false);

    if (!res.ok || !res.data) {
      setNote({ tone: "err", text: res.error ?? "verification failed" });
      return;
    }

    if (res.data.isNewUser) {
      setSignupToken(res.data.signupToken);
      setStep("profile");
      setNote({ tone: "ok", text: "number verified — finish setting up the account" });
      return;
    }

    saveSession(res.data.token, res.data.user);
    onAuthed(res.data.user);
  };

  const finishSignup = async () => {
    setBusy(true);
    setNote(null);
    const res = await api.completeSignup({ signupToken, name, role });
    setBusy(false);

    if (!res.ok || !res.data) {
      setNote({ tone: "err", text: res.error ?? "signup failed" });
      return;
    }
    saveSession(res.data.token, res.data.user);
    onAuthed(res.data.user);
  };

  const adminLogin = async () => {
    setBusy(true);
    setNote(null);
    const res = await api.login({ email: adminEmail, password: adminPassword });
    setBusy(false);
    if (!res.ok || !res.data) {
      setNote({ tone: "err", text: res.error ?? "login failed" });
      return;
    }
    saveSession(res.data.token, res.data.user);
    onAuthed(res.data.user);
  };

  const fallbacks = channels.filter((c) => c.name !== "sms");

  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 py-8 sm:px-5 sm:py-10 md:grid-cols-[1.1fr_1fr]">
      <div>
        <Eyebrow>Operator sign-in</Eyebrow>
        <h1
          className="mt-3 text-3xl font-semibold leading-[1.05] tracking-tight text-ink sm:text-4xl"
          style={{ letterSpacing: "-0.02em" }}
        >
          Patch into a line.
        </h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-dim">
          Sign in with a mobile number and a one-time code. Each browser tab holds one
          login — to watch a paid call bill in real time, open two tabs, sign in as a{" "}
          <span className="text-amber">user</span> here and a{" "}
          <span className="text-teal">service provider</span> there, then call across.
        </p>

        <div className="mt-5 flex gap-1.5">
          <button
            onClick={() => {
              setMode("otp");
              setNote(null);
            }}
            style={{ borderRadius: 3 }}
            className={`border px-3 py-1.5 text-xs font-medium uppercase tracking-wider transition ${
              mode === "otp"
                ? "border-teal bg-teal text-bg"
                : "border-line text-dim hover:text-ink"
            }`}
          >
            Phone + OTP
          </button>
          <button
            onClick={() => {
              setMode("admin");
              setNote(null);
            }}
            style={{ borderRadius: 3 }}
            className={`border px-3 py-1.5 text-xs font-medium uppercase tracking-wider transition ${
              mode === "admin"
                ? "border-teal bg-teal text-bg"
                : "border-line text-dim hover:text-ink"
            }`}
          >
            Admin
          </button>
        </div>

        <div className="mt-4">
          <Panel>
            {mode === "admin" && (
              <div className="space-y-3">
                <Field
                  label="Email"
                  value={adminEmail}
                  type="email"
                  onChange={(e) => setAdminEmail(e.target.value)}
                />
                <Field
                  label="Password"
                  value={adminPassword}
                  type="password"
                  onChange={(e) => setAdminPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !busy && adminLogin()}
                />
                <Btn
                  tone="solid"
                  onClick={adminLogin}
                  disabled={busy || !adminEmail || !adminPassword}
                  className="w-full"
                >
                  {busy ? "…" : "Sign in as admin"}
                </Btn>
                <p className="text-xs leading-relaxed text-dim">
                  The first admin is bootstrapped from{" "}
                  <span className="data text-teal">ADMIN_BOOTSTRAP_EMAIL</span> /{" "}
                  <span className="data text-teal">ADMIN_BOOTSTRAP_PASSWORD</span> in the
                  backend&apos;s .env, on startup, only if no admin exists yet. Admins have no
                  phone — an admin login that needed SMS would be unreachable exactly when SMS
                  is broken.
                </p>
              </div>
            )}

            {mode === "otp" && step === "phone" && (
              <div className="space-y-3">
                <Field
                  label="Mobile number"
                  value={phone}
                  inputMode="tel"
                  onChange={(e) => setPhone(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !busy && sendOtp()}
                  placeholder="+91 78690 88589"
                />
                <Btn tone="solid" onClick={() => sendOtp()} disabled={busy || !phone} className="w-full">
                  {busy ? "…" : "Send code"}
                </Btn>
                <p className="text-xs leading-relaxed text-dim">
                  A bare 10-digit number is treated as Indian (+91). Bypass numbers configured
                  in the admin panel skip delivery and accept their fixed code.
                </p>
              </div>
            )}

            {mode === "otp" && step === "code" && (
              <div className="space-y-3">
                <Field
                  label={`Code sent to ${phone}`}
                  value={code}
                  inputMode="numeric"
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !busy && verify()}
                  placeholder="482915"
                />
                <Btn tone="solid" onClick={verify} disabled={busy || !code} className="w-full">
                  {busy ? "…" : "Verify"}
                </Btn>

                <div className="flex flex-wrap items-center gap-2">
                  <Btn
                    tone="ghost"
                    onClick={() => resend("sms")}
                    disabled={busy || cooldown > 0}
                  >
                    {cooldown > 0 ? `Resend SMS (${cooldown}s)` : "Resend SMS"}
                  </Btn>
                  {fallbacks.map((c) => (
                    <Btn
                      key={c.name}
                      tone="teal"
                      onClick={() => resend(c.name)}
                      disabled={busy || cooldown > 0}
                    >
                      Get it on {c.label}
                    </Btn>
                  ))}
                  <Btn tone="ghost" onClick={reset}>
                    Change number
                  </Btn>
                </div>

                {fallbacks.length === 0 && (
                  <p className="text-xs leading-relaxed text-dim">
                    Only SMS is enabled server-side. Once a WhatsApp sender is configured, a
                    fallback button appears here automatically — the same code is re-sent, never
                    a new one.
                  </p>
                )}
              </div>
            )}

            {mode === "otp" && step === "profile" && (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-dim">
                  <span className="data text-teal">{phone}</span> is new here. Pick a role to
                  finish — a wallet is created automatically.
                </p>
                <Field
                  label="Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ada Lovelace"
                />
                <SelectField
                  label="Role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as Role)}
                >
                  <option value="user">user</option>
                  <option value="service_provider">service_provider</option>
                </SelectField>
                <Btn
                  tone="solid"
                  onClick={finishSignup}
                  disabled={busy || !name}
                  className="w-full"
                >
                  {busy ? "…" : "Create account & sign in"}
                </Btn>
                <Btn tone="ghost" onClick={reset} className="w-full">
                  Start over
                </Btn>
              </div>
            )}

            {note && (
              <p
                className={`data mt-3 text-xs ${
                  note.tone === "ok" ? "text-teal" : "text-alert"
                }`}
              >
                {note.text}
              </p>
            )}
          </Panel>
        </div>
      </div>

      <SeedTools />
    </div>
  );
}

function SeedTools() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [rateAudio, setRateAudio] = useState("8");
  const [rateVideo, setRateVideo] = useState("20");
  const [balance, setBalance] = useState("1000");
  const [topPhone, setTopPhone] = useState("");
  const [topAmount, setTopAmount] = useState("500");
  const [note, setNote] = useState<Note>(null);

  const seed = async () => {
    setNote(null);
    const res = await api.seedUser({
      phone,
      name,
      role,
      ...(role === "service_provider"
        ? {
            ratePerMinuteAudio: Number(rateAudio),
            ratePerMinuteVideo: Number(rateVideo),
          }
        : {}),
      ...(balance ? { initialBalance: Number(balance) } : {}),
    });
    if (!res.ok) return setNote({ tone: "err", text: `seed: ${res.error}` });
    setNote({
      tone: "ok",
      text: `seeded ${res.data?.user.phone} · balance ${res.data?.wallet?.balance ?? "—"}`,
    });
  };

  const topup = async () => {
    setNote(null);
    const res = await api.seedTopup({ phone: topPhone, amount: Number(topAmount) });
    if (!res.ok) return setNote({ tone: "err", text: `topup: ${res.error}` });
    setNote({
      tone: "ok",
      text: `${res.data?.user.phone} balance → ${res.data?.wallet.balance}`,
    });
  };

  return (
    <Panel title="Seed test lines · dev only">
      <p className="mb-4 text-xs leading-relaxed text-dim">
        Create or upsert accounts by phone and fund wallets without leaving the console.
        Seeded accounts still sign in through the OTP flow. Balance is abstract credits.
      </p>
      <div className="space-y-3">
        <Field
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Grace Hopper"
        />
        <Field
          label="Phone"
          value={phone}
          inputMode="tel"
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+91 90000 00001"
        />
        <SelectField
          label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          <option value="user">user</option>
          <option value="service_provider">service_provider</option>
        </SelectField>
        <Field
          label="Initial balance"
          value={balance}
          inputMode="numeric"
          onChange={(e) => setBalance(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Audio rate / min"
            value={rateAudio}
            inputMode="numeric"
            disabled={role !== "service_provider"}
            onChange={(e) => setRateAudio(e.target.value)}
          />
          <Field
            label="Video rate / min"
            value={rateVideo}
            inputMode="numeric"
            disabled={role !== "service_provider"}
            onChange={(e) => setRateVideo(e.target.value)}
          />
        </div>
        <Btn tone="teal" onClick={seed} className="w-full">
          Seed account
        </Btn>

        <div className="my-2 border-t border-line" />

        <Eyebrow>Top up existing wallet</Eyebrow>
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field
            label="Phone"
            value={topPhone}
            inputMode="tel"
            onChange={(e) => setTopPhone(e.target.value)}
            placeholder="+91 90000 00001"
          />
          <Field
            label="Amount"
            value={topAmount}
            inputMode="numeric"
            onChange={(e) => setTopAmount(e.target.value)}
          />
        </div>
        <Btn tone="ghost" onClick={topup} className="w-full">
          Top up
        </Btn>

        {note && (
          <p
            className={`data text-xs ${note.tone === "ok" ? "text-teal" : "text-alert"}`}
          >
            {note.text}
          </p>
        )}
      </div>
    </Panel>
  );
}
