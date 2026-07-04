"use client";

import { useState } from "react";
import { api } from "../lib/api";
import { saveSession } from "../lib/session";
import type { Role, SessionUser } from "../lib/types";
import { Btn, Eyebrow, Field, Panel, SelectField } from "./ui";

type Note = { tone: "ok" | "err"; text: string } | null;

export function AuthGate({ onAuthed }: { onAuthed: (u: SessionUser) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setNote(null);
    if (mode === "register") {
      const reg = await api.register({ email, password, name, role });
      if (!reg.ok) {
        setNote({ tone: "err", text: `register: ${reg.error}` });
        setBusy(false);
        return;
      }
    }
    const login = await api.login({ email, password });
    setBusy(false);
    if (!login.ok || !login.data) {
      setNote({ tone: "err", text: `login: ${login.error}` });
      return;
    }
    saveSession(login.data.token, login.data.user);
    onAuthed(login.data.user);
  };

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
          Each browser tab holds one login. To watch a paid call bill in real
          time, open two tabs — sign in as a{" "}
          <span className="text-amber">user</span> here and a{" "}
          <span className="text-teal">service provider</span> there — then call
          across.
        </p>

        <div className="mt-7">
          <Panel>
            <div className="mb-4 flex gap-1">
              {(["login", "register"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`data px-3 py-1.5 text-xs uppercase tracking-wider transition ${
                    mode === m
                      ? "bg-ink text-bg"
                      : "border border-line text-dim hover:text-ink"
                  }`}
                  style={{ borderRadius: 3 }}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {mode === "register" && (
                <>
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
                </>
              )}
              <Field
                label="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ada@test.com"
              />
              <Field
                label="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                placeholder="••••••••"
              />
              <Btn tone="solid" onClick={submit} disabled={busy} className="w-full">
                {busy ? "…" : mode === "login" ? "Sign in" : "Register & sign in"}
              </Btn>
              {note && (
                <p
                  className={`data text-xs ${
                    note.tone === "ok" ? "text-teal" : "text-alert"
                  }`}
                >
                  {note.text}
                </p>
              )}
            </div>
          </Panel>
        </div>
      </div>

      <SeedTools />
    </div>
  );
}

function SeedTools() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("password123");
  const [role, setRole] = useState<Role>("user");
  const [rateAudio, setRateAudio] = useState("8");
  const [rateVideo, setRateVideo] = useState("20");
  const [balance, setBalance] = useState("1000");
  const [topEmail, setTopEmail] = useState("");
  const [topAmount, setTopAmount] = useState("500");
  const [note, setNote] = useState<Note>(null);

  const seed = async () => {
    setNote(null);
    const res = await api.seedUser({
      email,
      password,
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
      text: `seeded ${res.data?.user.email} · balance ${
        res.data?.wallet?.balance ?? "—"
      }`,
    });
  };

  const topup = async () => {
    setNote(null);
    const res = await api.seedTopup({
      email: topEmail,
      amount: Number(topAmount),
    });
    if (!res.ok) return setNote({ tone: "err", text: `topup: ${res.error}` });
    setNote({
      tone: "ok",
      text: `${res.data?.user.email} balance → ${res.data?.wallet.balance}`,
    });
  };

  return (
    <Panel title="Seed test lines · dev only">
      <p className="mb-4 text-xs leading-relaxed text-dim">
        Create or upsert accounts and fund wallets without leaving the console.
        Wallet balance is abstract credits.
      </p>
      <div className="space-y-3">
        <Field
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Grace Hopper"
        />
        <Field
          label="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="grace@test.com"
        />
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="user">user</option>
            <option value="service_provider">service_provider</option>
          </SelectField>
          <Field
            label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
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
            label="Email"
            value={topEmail}
            onChange={(e) => setTopEmail(e.target.value)}
            placeholder="grace@test.com"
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
            className={`data text-xs ${
              note.tone === "ok" ? "text-teal" : "text-alert"
            }`}
          >
            {note.text}
          </p>
        )}
      </div>
    </Panel>
  );
}
