"use client";

import type { LogEntry, LogKind } from "../lib/types";
import { Eyebrow } from "./ui";

const KIND_COLOR: Record<LogKind, string> = {
  out: "text-ink",
  in: "text-dim",
  info: "text-dim",
  credit: "text-teal",
  debit: "text-amber",
  error: "text-alert",
};

const KIND_MARK: Record<LogKind, string> = {
  out: "→",
  in: "←",
  info: "·",
  credit: "+",
  debit: "−",
  error: "!",
};

export function EventLog({
  log,
  onClear,
}: {
  log: LogEntry[];
  onClear: () => void;
}) {
  return (
    <div
      className="flex h-full flex-col border border-line bg-panel"
      style={{ borderRadius: 3 }}
    >
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <Eyebrow>Event stream</Eyebrow>
        <button
          onClick={onClear}
          className="data text-xs text-dim hover:text-ink"
        >
          clear
        </button>
      </header>
      <div className="flex-1 overflow-y-auto p-2">
        {log.length === 0 ? (
          <p className="px-2 py-3 text-xs text-dim">
            No traffic yet. Actions and socket events land here, newest first.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {log.map((e) => (
              <li
                key={e.id}
                className="grid grid-cols-[auto_1fr] gap-2 px-2 py-1 text-xs leading-snug"
              >
                <span className="data text-dim">{e.ts}</span>
                <span>
                  <span className={`data ${KIND_COLOR[e.kind]}`}>
                    {KIND_MARK[e.kind]} {e.label}
                  </span>
                  {e.detail && (
                    <span className="data ml-2 text-dim">{e.detail}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
