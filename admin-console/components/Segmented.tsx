"use client";

import { cn } from "@/lib/utils";

/**
 * A single grouped control for a low-cardinality, always-relevant, mutually-exclusive
 * choice (status, a binary sort) — reads as ONE pill-shaped unit with a lifted active
 * segment, not a row of separately-bordered buttons competing for the same visual weight.
 * Follows this console's own button vocabulary (pill chrome, `--ring` never used as a fill)
 * rather than introducing a new shape. Reach for a `Select` instead once a choice grows
 * past ~3-4 options or represents an ordering rather than a subset — this control is
 * deliberately for the short list, not a scalable one.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  labelledBy,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  className?: string;
  labelledBy?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      className={cn("inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5", className)}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-full px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-colors",
            value === o.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
