"use client";

import { useEffect, useState } from "react";
import { ping } from "../lib/api";
import { getBaseUrl, setBaseUrl } from "../lib/session";
import { StatusDot } from "./ui";

export function TopBar({
  socket,
  identity,
}: {
  socket?: { connected: boolean; error: string | null };
  identity?: { name: string; onSignOut: () => void };
}) {
  const [base, setBase] = useState("");
  const [apiUp, setApiUp] = useState<boolean | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBase(getBaseUrl());
  }, []);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const up = await ping();
      if (alive) setApiUp(up);
    };
    check();
    const t = setInterval(check, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [base]);

  const save = () => {
    setBaseUrl(base);
    setBase(getBaseUrl());
    setEditing(false);
    // base URL affects the socket auth handshake — reload to reconnect cleanly.
    location.reload();
  };

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-line bg-panel px-4 py-3 sm:px-5">
      <div className="flex items-baseline gap-3">
        <span
          className="text-sm font-bold tracking-tight text-ink"
          style={{ letterSpacing: "-0.01em" }}
        >
          FIDHA
        </span>
        <span className="eyebrow hidden sm:inline">
          Switchboard · API test console
        </span>
        <span className="eyebrow sm:hidden">Switchboard</span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="eyebrow shrink-0">endpoint</span>
          {editing ? (
            <div className="flex items-center gap-1">
              <input
                value={base}
                onChange={(e) => setBase(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && save()}
                className="w-44 border border-line bg-panel-2 px-2 py-1 text-xs text-ink focus:border-teal focus:outline-none sm:w-56"
                style={{ borderRadius: 3 }}
                autoFocus
              />
              <button
                onClick={save}
                className="data text-xs text-teal hover:opacity-80"
              >
                save
              </button>
            </div>
          ) : (
            <button
              onClick={() => setEditing(true)}
              className="data max-w-[46vw] truncate text-xs text-dim hover:text-ink sm:max-w-none"
            >
              {base}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <StatusDot state={apiUp ? "live" : apiUp === false ? "alert" : "off"} />
          <span className="eyebrow">
            api {apiUp ? "up" : apiUp === false ? "down" : "…"}
          </span>
        </div>

        {socket && (
          <div className="flex items-center gap-2">
            <StatusDot
              state={socket.connected ? "live" : socket.error ? "alert" : "off"}
            />
            <span className="eyebrow">
              socket {socket.connected ? "live" : "off"}
            </span>
          </div>
        )}

        {identity && (
          <div className="flex items-center gap-2">
            <span className="data hidden max-w-[28vw] truncate text-xs text-dim sm:inline">
              {identity.name}
            </span>
            <button
              onClick={identity.onSignOut}
              className="border border-line px-2.5 py-1 text-xs text-ink hover:border-alert hover:text-alert"
              style={{ borderRadius: 3 }}
            >
              sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
