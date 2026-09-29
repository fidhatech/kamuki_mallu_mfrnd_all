"use client";

import { Check, type LucideIcon } from "lucide-react";
import { BorderBeam } from "./ui/border-beam";
import { cn } from "@/lib/utils";

export type ChoiceTile<T extends string> = {
  value: T;
  label: string;
  icon: LucideIcon;
  blurb: string;
  /** Shown instead of the blurb, and the tile disabled, when this option can't be chosen. */
  unavailable?: string;
  /** Marks the option that moves real money: while it is active its border carries a beam. */
  live?: boolean;
};

/** A radio group of explained options, for a setting where each choice needs a sentence. */
export function ChoiceTiles<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: ChoiceTile<T>[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2">
      {options.map(({ value: v, label: title, icon: Icon, blurb, unavailable, live }) => {
        const active = value === v;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={!!unavailable}
            onClick={() => onChange(v)}
            className={cn(
              "relative flex gap-3 overflow-hidden rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              active ? "border-primary bg-accent/60" : "border-border hover:bg-muted/60",
              unavailable && "cursor-not-allowed opacity-70 hover:bg-transparent",
            )}
          >
            <span
              className={cn(
                "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full",
                active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
              )}
            >
              <Icon className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-sm font-medium">
                {title}
                {active && <Check className="size-3.5 text-primary" aria-hidden />}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{unavailable ?? blurb}</span>
            </span>
            {active && live && (
              <BorderBeam size={70} duration={5} colorFrom="var(--ring)" colorTo="var(--primary)" borderWidth={1.5} />
            )}
          </button>
        );
      })}
    </div>
  );
}
