"use client";

import { Slider } from "./ui/slider";

/**
 * A bounded dual-thumb range filter. The domain itself is finite (`min`..`max`), but the
 * *filter* it produces is open-ended at either edge — dragging the low thumb to `min` or the
 * high thumb to `max` means "no bound on this side", not "exactly {min}"/"exactly {max}". A
 * price or lifetime-spend range genuinely has no natural ceiling, so the last notch reads as
 * "{max}+" rather than silently capping what an admin can filter for.
 */
export function RangeSlider({
  label,
  min,
  max,
  step = 1,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: [number, number];
  onChange: (v: [number, number]) => void;
}) {
  const lowOpen = value[0] <= min;
  const highOpen = value[1] >= max;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums text-foreground">
          {lowOpen ? "Any" : value[0].toLocaleString("en-IN")}
          {" – "}
          {highOpen ? `${max.toLocaleString("en-IN")}+` : value[1].toLocaleString("en-IN")}
        </span>
      </div>
      <Slider
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={(v) => onChange(v as [number, number])}
      />
    </div>
  );
}
