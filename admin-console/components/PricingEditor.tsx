"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Crown, ImageIcon, MessageCircle, Phone, RotateCcw, Video, type LucideIcon } from "lucide-react";
import { BorderBeam } from "./ui/border-beam";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { cn } from "../lib/utils";
import type { BillingBlocks, Commission, PlatformPricing, Pricing } from "../lib/types";

// One editor for both places prices are set: the platform-wide Pricing page, and a single
// creator's Pricing tab, where an empty field means "follow the platform". Each row shows
// where a charge actually goes, split the way the backend splits it (platformPricingService
// .splitCharge: the platform's share rounds up), so an admin sees the creator's cut before
// saving rather than doing the arithmetic.

type PriceKey = keyof Pricing;
type Stream = keyof Commission;
type BlockStream = keyof BillingBlocks;
const BLOCK_STREAMS: BlockStream[] = ["audio", "video", "chat"];
const isTimed = (s: Stream): s is BlockStream => (BLOCK_STREAMS as string[]).includes(s);

/** Billing units an admin can pick. A timed price buys one block, charged as it starts. */
const BLOCK_PRESETS = [1, 10, 15, 30, 60, 300, 600, 900, 1800, 3600];
/** Subscription periods an admin can pick, in days. */
const PERIOD_PRESETS = [1, 7, 14, 30, 90, 180, 365];

/** 1 → "day", 7 → "week", 14 → "2 weeks", 30 → "30 days", 365 → "year". */
export const periodLabel = (d: number) =>
  d === 1 ? "day" : d === 365 ? "year" : d % 7 === 0 && d <= 28 ? (d === 7 ? "week" : `${d / 7} weeks`) : `${d} days`;

/** 1 → "second", 10 → "10 seconds", 60 → "minute", 300 → "5 minutes", 3600 → "hour". */
export const blockLabel = (s: number) => {
  const [n, unit] = s % 3600 === 0 ? [s / 3600, "hour"] : s % 60 === 0 ? [s / 60, "minute"] : [s, "second"];
  return n === 1 ? unit : `${n} ${unit}s`;
};

const ROWS: { stream: Stream; priceKey: PriceKey | null; label: string; unit: string; icon: LucideIcon }[] = [
  { stream: "audio", priceKey: "audioPerMinute", label: "Audio calls", unit: "per minute", icon: Phone },
  { stream: "video", priceKey: "videoPerMinute", label: "Video calls", unit: "per minute", icon: Video },
  { stream: "chat", priceKey: "chatPerMinute", label: "Chat", unit: "per minute", icon: MessageCircle },
  { stream: "subscription", priceKey: "subscriptionWeekly", label: "Subscription", unit: "per week", icon: Crown },
  { stream: "content", priceKey: null, label: "Paid posts", unit: "creator prices each post", icon: ImageIcon },
];

/** Paid posts have no single price, so their split is shown on a round 100 coins. */
const CONTENT_SAMPLE = 100;

export const splitCharge = (amount: number, percent: number) => {
  const platform = Math.min(amount, Math.floor((amount * percent + 99) / 100));
  return { platform, creator: amount - platform };
};

export interface PricingValues {
  pricing: Record<PriceKey, number | null>;
  commission: Record<Stream, number | null>;
  billingBlockSeconds: Record<BlockStream, number | null>;
  subscriptionPeriodDays: number | null;
}

export interface PricingChanges {
  pricing: Partial<Record<PriceKey, number | null>>;
  commission: Partial<Record<Stream, number | null>>;
  billingBlockSeconds: Partial<Record<BlockStream, number | null>>;
  /** undefined = unchanged, null = follow the platform (creator mode). */
  subscriptionPeriodDays?: number | null;
}

type Draft = {
  pricing: Record<PriceKey, string>;
  commission: Record<Stream, string>;
  /** "" = follow the platform (creator mode only). */
  blocks: Record<BlockStream, string>;
  period: string;
};

// Every read tolerates a missing field: an older API (or a cached page) may predate blocks
// and periods, and the editor must still open rather than crash.
const toDraft = (v: PricingValues): Draft => ({
  blocks: Object.fromEntries(
    BLOCK_STREAMS.map((s) => [s, v.billingBlockSeconds?.[s] == null ? "" : String(v.billingBlockSeconds[s])]),
  ) as Draft["blocks"],
  period: v.subscriptionPeriodDays == null ? "" : String(v.subscriptionPeriodDays),
  pricing: Object.fromEntries(
    Object.entries(v.pricing).map(([k, n]) => [k, n === null ? "" : String(n)]),
  ) as Draft["pricing"],
  commission: Object.fromEntries(
    Object.entries(v.commission).map(([k, n]) => [k, n === null ? "" : String(n)]),
  ) as Draft["commission"],
});

const parse = (s: string): number | null => (s.trim() === "" ? null : Number(s));

const priceError = (s: string) => {
  const n = parse(s);
  return n !== null && (!Number.isInteger(n) || n < 0) ? "Whole coins, 0 or more" : null;
};

const percentError = (s: string, required: boolean) => {
  const n = parse(s);
  if (n === null) return required ? "Enter a percent" : null;
  return !Number.isInteger(n) || n < 0 || n > 100 ? "Whole percent, 0 to 100" : null;
};

function NumberCell({
  id,
  label,
  shortLabel,
  value,
  onChange,
  placeholder,
  suffix,
  error,
  hint,
  onReset,
}: {
  id: string;
  label: string;
  /** Visible label on narrow screens, where the table header is hidden. */
  shortLabel: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  suffix: string;
  error: string | null;
  hint: React.ReactNode;
  onReset?: () => void;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-xs text-muted-foreground lg:sr-only">
        {shortLabel}
      </label>
      <div className="relative">
        <Input
          id={id}
          aria-label={label}
          inputMode="numeric"
          value={value}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.-]/g, ""))}
          className={cn("pr-14 font-mono tabular-nums", onReset && "border-primary/60")}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
          {suffix}
        </span>
      </div>
      <div id={`${id}-hint`} className="mt-1 flex min-h-5 items-center gap-1 text-xs">
        {error ? (
          <span className="text-destructive">{error}</span>
        ) : (
          <span className="truncate text-muted-foreground">{hint}</span>
        )}
        {onReset && !error && (
          <button
            type="button"
            onClick={onReset}
            aria-label={`Reset ${label} to the platform value`}
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded px-1 text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="size-3" aria-hidden />
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

/** "per minute ▾" / "per week ▾": how much time one price buys. In creator mode, "" follows
 * the platform. */
function UnitPicker({
  id,
  label,
  value,
  platformValue,
  presets,
  format,
  creatorMode,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  platformValue: number;
  presets: number[];
  format: (n: number) => string;
  creatorMode: boolean;
  onChange: (v: string) => void;
}) {
  const current = value === "" ? null : Number(value);
  const options = [...new Set([...presets, ...(current ? [current] : []), platformValue])].sort((a, b) => a - b);
  const PLATFORM = "platform";
  return (
    <Select value={value === "" ? PLATFORM : value} onValueChange={(v) => onChange(v === PLATFORM ? "" : String(v))}>
      <SelectTrigger
        id={id}
        aria-label={label}
        size="sm"
        className={cn(
          "mt-1 h-7 w-auto gap-1 border-dashed px-2 text-xs text-muted-foreground",
          creatorMode && value !== "" && "border-primary/60 text-primary",
        )}
      >
        <SelectValue>
          {(v: string) => (v === PLATFORM ? `per ${format(platformValue)}` : `per ${format(Number(v))}`)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {creatorMode && <SelectItem value={PLATFORM}>Platform, per {format(platformValue)}</SelectItem>}
        {options.map((s) => (
          <SelectItem key={s} value={String(s)}>
            per {format(s)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Where one charge goes: the creator's share in ink, the platform's in rose. */
function SplitBar({ amount, percent, sample }: { amount: number | null; percent: number; sample: boolean }) {
  if (amount === null) {
    return (
      <div>
        <div
          className="h-2 rounded-full bg-muted"
          style={{
            backgroundImage:
              "repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklch, var(--muted-foreground) 22%, transparent) 5px 7px)",
          }}
        />
        <p className="mt-2 text-xs text-muted-foreground">Not offered until it has a price.</p>
      </div>
    );
  }
  const { platform, creator } = splitCharge(amount, percent);
  const creatorShare = amount === 0 ? 100 : (creator / amount) * 100;
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-primary" aria-hidden>
        <motion.div
          className="h-full bg-foreground/85"
          initial={false}
          animate={{ width: `${creatorShare}%` }}
          transition={{ type: "spring", stiffness: 220, damping: 30 }}
        />
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        {amount === 0 ? (
          <span>Free, no money moves</span>
        ) : (
          <>
            <span>
              Creator gets <span className="font-mono font-medium text-foreground tabular-nums">{creator}</span>
            </span>
            <span>
              Platform keeps <span className="font-mono font-medium text-primary tabular-nums">{platform}</span>
            </span>
            {sample && <span>of every {CONTENT_SAMPLE}</span>}
          </>
        )}
      </p>
    </div>
  );
}

export function PricingEditor({
  mode,
  platform,
  values,
  onSave,
}: {
  /** "platform" edits the platform-wide values; "creator" edits one creator's overrides. */
  mode: "platform" | "creator";
  platform: PlatformPricing;
  /** Platform mode: the platform values. Creator mode: the overrides (null = follows platform). */
  values: PricingValues;
  onSave: (changes: PricingChanges) => Promise<boolean>;
}) {
  const initial = useMemo(() => toDraft(values), [values]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(initial);
  }, [initial]);

  const isCreator = mode === "creator";

  const changes: PricingChanges = { pricing: {}, commission: {}, billingBlockSeconds: {} };
  let errors = 0;
  for (const s of BLOCK_STREAMS) {
    if (draft.blocks[s] !== initial.blocks[s]) changes.billingBlockSeconds[s] = parse(draft.blocks[s]);
  }
  if (draft.period !== initial.period) changes.subscriptionPeriodDays = parse(draft.period);
  for (const row of ROWS) {
    if (row.priceKey) {
      if (priceError(draft.pricing[row.priceKey])) errors += 1;
      else if (draft.pricing[row.priceKey] !== initial.pricing[row.priceKey]) {
        changes.pricing[row.priceKey] = parse(draft.pricing[row.priceKey]);
      }
    }
    if (percentError(draft.commission[row.stream], !isCreator)) errors += 1;
    else if (draft.commission[row.stream] !== initial.commission[row.stream]) {
      changes.commission[row.stream] = parse(draft.commission[row.stream]);
    }
  }
  const changeCount =
    Object.keys(changes.pricing).length +
    Object.keys(changes.commission).length +
    Object.keys(changes.billingBlockSeconds).length +
    (changes.subscriptionPeriodDays !== undefined ? 1 : 0);
  // An invalid field counts too, so the bar (and its disabled Save) stays up while it's fixed.
  const dirty = changeCount > 0 || errors > 0;

  const save = async () => {
    setSaving(true);
    await onSave(changes);
    setSaving(false);
  };

  const setPrice = (k: PriceKey, v: string) => setDraft((d) => ({ ...d, pricing: { ...d.pricing, [k]: v } }));
  const setPercent = (k: Stream, v: string) =>
    setDraft((d) => ({ ...d, commission: { ...d.commission, [k]: v } }));
  const setBlock = (k: BlockStream, v: string) => setDraft((d) => ({ ...d, blocks: { ...d.blocks, [k]: v } }));
  const platformBlock = (s: BlockStream) => platform.billingBlockSeconds?.[s] ?? 60;
  const platformPeriod = platform.subscriptionPeriodDays ?? 7;

  const platformPrice = (k: PriceKey) => platform.pricing[k];
  const shownPlatformPrice = (k: PriceKey) => (platformPrice(k) === null ? "not offered" : `${platformPrice(k)} coins`);

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative overflow-hidden rounded-xl border border-border bg-card">
        {dirty && <BorderBeam size={120} duration={7} className="opacity-80" />}

        <div className="hidden grid-cols-[minmax(12rem,1.1fr)_minmax(9rem,0.8fr)_minmax(8rem,0.7fr)_minmax(14rem,1.4fr)] gap-5 border-b border-border px-5 py-3 text-xs text-muted-foreground lg:grid">
          <span>Stream</span>
          <span>Price</span>
          <span>Platform cut</span>
          <span>Where each charge goes</span>
        </div>

        <ul className="divide-y divide-border">
          {ROWS.map((row) => {
            const Icon = row.icon;
            const priceDraft = row.priceKey ? draft.pricing[row.priceKey] : "";
            const percentDraft = draft.commission[row.stream];
            const priceOverridden = isCreator && row.priceKey !== null && priceDraft.trim() !== "";
            const percentOverridden = isCreator && percentDraft.trim() !== "";
            const blockOverridden = isCreator && isTimed(row.stream) && draft.blocks[row.stream] !== "";
            const periodOverridden = isCreator && row.stream === "subscription" && draft.period !== "";
            const custom = priceOverridden || percentOverridden || blockOverridden || periodOverridden;

            const effectivePrice = row.priceKey
              ? priceError(priceDraft)
                ? null
                : (parse(priceDraft) ?? (isCreator ? platformPrice(row.priceKey) : null))
              : CONTENT_SAMPLE;
            const effectivePercent = percentError(percentDraft, false)
              ? 0
              : (parse(percentDraft) ?? (isCreator ? platform.commission[row.stream] : 0));

            return (
              <li
                key={row.stream}
                className={cn(
                  "relative grid grid-cols-2 gap-x-3 gap-y-3 px-5 py-4 transition-colors lg:grid-cols-[minmax(12rem,1.1fr)_minmax(9rem,0.8fr)_minmax(8rem,0.7fr)_minmax(14rem,1.4fr)] lg:items-start lg:gap-5",
                  custom && "bg-accent/40",
                )}
              >
                <motion.span
                  aria-hidden
                  className="absolute inset-y-0 left-0 w-0.5 origin-top bg-primary"
                  initial={false}
                  animate={{ scaleY: custom ? 1 : 0 }}
                  transition={{ duration: 0.25 }}
                />
                <div className="col-span-2 flex items-start gap-3 lg:col-span-1">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {row.label}
                      {custom && (
                        <Badge variant="outline" className="border-primary/50 text-primary">
                          Custom
                        </Badge>
                      )}
                    </p>
                    {isTimed(row.stream) ? (
                      <UnitPicker
                        id={`block-${row.stream}`}
                        label={`${row.label} billing unit`}
                        value={draft.blocks[row.stream]}
                        platformValue={platformBlock(row.stream)}
                        presets={BLOCK_PRESETS}
                        format={blockLabel}
                        creatorMode={isCreator}
                        onChange={(v) => setBlock(row.stream as BlockStream, v)}
                      />
                    ) : row.stream === "subscription" ? (
                      <UnitPicker
                        id="period-subscription"
                        label="Subscription period"
                        value={draft.period}
                        platformValue={platformPeriod}
                        presets={PERIOD_PRESETS}
                        format={periodLabel}
                        creatorMode={isCreator}
                        onChange={(v) => setDraft((d) => ({ ...d, period: v }))}
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">{row.unit}</p>
                    )}
                  </div>
                </div>

                {row.priceKey ? (
                  <NumberCell
                    id={`price-${row.stream}`}
                    label={`${row.label} price`}
                    shortLabel="Price"
                    value={priceDraft}
                    onChange={(v) => setPrice(row.priceKey!, v)}
                    placeholder={isCreator ? String(platformPrice(row.priceKey) ?? "") : "Off"}
                    suffix="coins"
                    error={priceError(priceDraft)}
                    hint={
                      isCreator
                        ? priceOverridden
                          ? `Platform is ${shownPlatformPrice(row.priceKey)}`
                          : `Follows platform, ${shownPlatformPrice(row.priceKey)}`
                        : parse(priceDraft) === 0
                          ? "Free for everyone"
                          : priceDraft.trim() === ""
                            ? "Empty means off"
                            : " "
                    }
                    onReset={priceOverridden ? () => setPrice(row.priceKey!, "") : undefined}
                  />
                ) : (
                  <p className="pt-2 text-xs text-muted-foreground lg:pt-2.5">Set on each post by the creator.</p>
                )}

                <NumberCell
                  id={`commission-${row.stream}`}
                  label={`${row.label} platform cut`}
                  shortLabel="Platform cut"
                  value={percentDraft}
                  onChange={(v) => setPercent(row.stream, v)}
                  placeholder={isCreator ? String(platform.commission[row.stream]) : "0"}
                  suffix="%"
                  error={percentError(percentDraft, !isCreator)}
                  hint={
                    isCreator
                      ? percentOverridden
                        ? `Platform is ${platform.commission[row.stream]}%`
                        : `Follows platform, ${platform.commission[row.stream]}%`
                      : " "
                  }
                  onReset={percentOverridden ? () => setPercent(row.stream, "") : undefined}
                />

                <div className="col-span-2 lg:col-span-1 lg:pt-3">
                  <SplitBar amount={effectivePrice} percent={effectivePercent} sample={row.priceKey === null} />
                </div>
              </li>
            );
          })}
        </ul>

        <AnimatePresence initial={false}>
          {dirty && (
            <motion.div
              key="savebar"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden border-t border-border bg-muted/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <p className="text-sm text-muted-foreground">
                  {changeCount} unsaved {changeCount === 1 ? "change" : "changes"}
                  {!isCreator && ", applies to every creator without a custom value"}
                </p>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setDraft(initial)} disabled={saving}>
                    Discard
                  </Button>
                  <Button size="sm" onClick={save} disabled={saving || errors > 0}>
                    {saving ? "Saving…" : "Save pricing"}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </MotionConfig>
  );
}
