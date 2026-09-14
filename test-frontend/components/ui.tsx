"use client";

import { ReactNode, useEffect } from "react";

export function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="eyebrow">{children}</div>;
}

export function Panel({
  title,
  right,
  children,
  className = "",
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`border border-line bg-panel ${className}`}
      style={{ borderRadius: 3 }}
    >
      {title && (
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <Eyebrow>{title}</Eyebrow>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Field({
  label,
  ...props
}: {
  label: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="eyebrow mb-1 block">{label}</span>
      <input
        {...props}
        className="w-full border border-line bg-panel-2 px-3 py-2 text-sm text-ink placeholder:text-dim focus:border-teal focus:outline-none"
        style={{ borderRadius: 3 }}
      />
    </label>
  );
}

export function SelectField({
  label,
  children,
  ...props
}: {
  label: string;
  children: ReactNode;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="block">
      <span className="eyebrow mb-1 block">{label}</span>
      <select
        {...props}
        className="w-full appearance-none border border-line bg-panel-2 px-3 py-2 text-sm text-ink focus:border-teal focus:outline-none"
        style={{ borderRadius: 3 }}
      >
        {children}
      </select>
    </label>
  );
}

type BtnTone = "solid" | "amber" | "teal" | "alert" | "ghost";

export function Btn({
  tone = "solid",
  children,
  className = "",
  ...props
}: {
  tone?: BtnTone;
  children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const tones: Record<BtnTone, string> = {
    solid: "bg-ink text-bg hover:opacity-90",
    amber: "bg-amber text-bg hover:opacity-90",
    teal: "bg-teal text-bg hover:opacity-90",
    alert: "bg-alert text-bg hover:opacity-90",
    ghost: "border border-line text-ink hover:border-dim bg-transparent",
  };
  return (
    <button
      {...props}
      style={{ borderRadius: 3 }}
      className={`px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  );
}

export function StatusDot({
  state,
}: {
  state: "live" | "off" | "alert";
}) {
  const cls =
    state === "live" ? "dot-live" : state === "alert" ? "dot-alert" : "dot-off";
  return <span className={`dot ${cls}`} />;
}

export function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: "amber" | "teal" | "ink";
}) {
  const color =
    tone === "amber"
      ? "text-amber"
      : tone === "teal"
        ? "text-teal"
        : "text-ink";
  return (
    <div>
      <div className="eyebrow mb-1">{label}</div>
      <div className={`data text-2xl ${color}`}>{value}</div>
    </div>
  );
}

/* ─────────────── Phase 5 additions ─────────────── */

export function Tabs({
  tabs,
  active,
  onSelect,
}: {
  tabs: { id: string; label: string; badge?: number }[];
  active: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <button
            key={t.id}
            onClick={() => onSelect(t.id)}
            style={{ borderRadius: 3 }}
            className={`flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium uppercase tracking-wider transition ${
              on
                ? "border-teal bg-teal text-bg"
                : "border-line text-dim hover:border-dim hover:text-ink"
            }`}
          >
            {t.label}
            {t.badge ? (
              <span
                className={`data px-1 text-[10px] ${on ? "text-bg" : "text-amber"}`}
              >
                {t.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

type BadgeTone = "teal" | "amber" | "alert" | "dim";

export function Badge({
  tone = "dim",
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  const tones: Record<BadgeTone, string> = {
    teal: "border-teal/50 text-teal",
    amber: "border-amber/50 text-amber",
    alert: "border-alert/50 text-alert",
    dim: "border-line text-dim",
  };
  return (
    <span
      style={{ borderRadius: 3 }}
      className={`data border px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function Note({
  tone = "dim",
  children,
}: {
  tone?: BadgeTone;
  children: ReactNode;
}) {
  const tones: Record<BadgeTone, string> = {
    teal: "text-teal",
    amber: "text-amber",
    alert: "text-alert",
    dim: "text-dim",
  };
  return <p className={`data text-xs ${tones[tone]}`}>{children}</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-dim">{children}</p>;
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
}) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 border border-line px-3 py-2 text-left transition hover:border-dim"
      style={{ borderRadius: 3 }}
    >
      <span>
        <span className="block text-sm text-ink">{label}</span>
        {hint && <span className="data block text-[11px] text-dim">{hint}</span>}
      </span>
      <span
        className={`data text-xs uppercase tracking-wider ${checked ? "text-teal" : "text-dim"}`}
      >
        {checked ? "on" : "off"}
      </span>
    </button>
  );
}

/** Resolves a mediaId to a presigned URL. Never cache these — they expire in minutes. */
export function MediaThumb({
  url,
  mimeType,
  className = "",
  label,
}: {
  url: string | null;
  mimeType?: string;
  className?: string;
  label?: string;
}) {
  if (!url) {
    return (
      <div
        className={`flex items-center justify-center border border-line bg-panel-2 ${className}`}
        style={{ borderRadius: 3 }}
      >
        <span className="data text-[10px] text-dim">{label ?? "no media"}</span>
      </div>
    );
  }
  if (mimeType?.startsWith("video/")) {
    return (
      <video
        src={url}
        controls
        playsInline
        className={`bg-panel-2 object-cover ${className}`}
        style={{ borderRadius: 3 }}
      />
    );
  }
  if (mimeType?.startsWith("audio/")) {
    return <audio src={url} controls className={`w-full ${className}`} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt={label ?? "media"}
      className={`bg-panel-2 object-cover ${className}`}
      style={{ borderRadius: 3 }}
    />
  );
}

/** A progress bar for uploads — the PUT goes straight to S3, so this is real progress. */
export function Progress({ ratio, label }: { ratio: number; label?: string }) {
  return (
    <div>
      {label && (
        <div className="mb-1 flex justify-between">
          <span className="eyebrow">{label}</span>
          <span className="data text-[11px] text-dim">
            {Math.round(ratio * 100)}%
          </span>
        </div>
      )}
      <div
        className="h-1 w-full overflow-hidden bg-panel-2"
        style={{ borderRadius: 3 }}
      >
        <div
          className="h-full bg-teal transition-[width] duration-200"
          style={{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%` }}
        />
      </div>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-bg/80 p-4 sm:p-8">
      <div
        className={`w-full border border-line bg-panel ${wide ? "max-w-3xl" : "max-w-lg"}`}
        style={{ borderRadius: 3 }}
      >
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <Eyebrow>{title}</Eyebrow>
          <button
            onClick={onClose}
            className="data text-xs text-dim hover:text-alert"
          >
            close
          </button>
        </header>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/**
 * The one place an access verdict turns into a button. Every paid action in both apps
 * should route through this rather than comparing a balance to a rate itself.
 */
export function VerdictButton({
  verdict,
  label,
  onAllowed,
  onSubscribe,
  onTopUp,
  tone = "teal",
}: {
  verdict: { allowed: boolean; reason: string | null; rate: number | null } | null;
  label: string;
  onAllowed: () => void;
  onSubscribe?: () => void;
  onTopUp?: () => void;
  tone?: "teal" | "amber" | "ghost" | "solid";
}) {
  if (!verdict) return <Btn tone="ghost" disabled>{label}</Btn>;

  if (verdict.allowed) {
    return (
      <Btn tone={tone} onClick={onAllowed}>
        {label}
        {verdict.rate !== null && ` · ${verdict.rate}/min`}
      </Btn>
    );
  }

  switch (verdict.reason) {
    case "subscription_required":
      return (
        <Btn tone="amber" onClick={onSubscribe} disabled={!onSubscribe}>
          Subscribe to {label.toLowerCase()}
        </Btn>
      );
    case "insufficient_balance":
      return (
        <Btn tone="ghost" onClick={onTopUp} disabled={!onTopUp}>
          Top up · {verdict.rate}/min
        </Btn>
      );
    case "blocked":
      return (
        <Btn tone="ghost" disabled>
          Blocked
        </Btn>
      );
    default:
      return (
        <Btn tone="ghost" disabled>
          Unavailable
        </Btn>
      );
  }
}

/** Copy for each access reason, matching what the implementation guide recommends. */
export const reasonCopy: Record<string, string> = {
  creator_unavailable: "Not available right now.",
  blocked: "You can't reach this account.",
  subscription_required: "A subscription is required.",
  insufficient_balance: "Not enough credits.",
  unlock_required: "Unlock to view.",
  session_inactive: "Start a chat session first.",
  not_found: "Not found.",
  forbidden: "Not allowed.",
  invalid_payload: "The app sent something invalid.",
  rate_limited: "Slow down a moment.",
};
