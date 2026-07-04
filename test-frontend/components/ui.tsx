"use client";

import { ReactNode } from "react";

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
