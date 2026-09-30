"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { BorderBeam } from "./ui/border-beam";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import type { CoinSettings } from "../lib/types";

// What a coin is worth, set once: users pay it per coin when they buy a pack, and creators are
// paid it per coin when they withdraw (backend: PayoutPolicy.creditToMinor). Packs are only
// coin amounts; their prices follow from the value, so they re-price live as it's typed.

const MIN_PACK_MINOR = 100; // ₹1, the gateway minimum

const rupees = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "1.5" → 150 paise; null when it isn't a positive amount with at most 2 decimals. */
const toMinor = (s: string): number | null => {
  if (!/^\d+(\.\d{1,2})?$/.test(s.trim())) return null;
  const minor = Math.round(Number(s) * 100);
  return minor >= 1 ? minor : null;
};

type Pack = { id?: string; credits: number };

export function CoinSettingsCard() {
  const [saved, setSaved] = useState<CoinSettings | null>(null);
  const [value, setValue] = useState("");
  const [packs, setPacks] = useState<Pack[]>([]);
  const [adding, setAdding] = useState("");
  const [saving, setSaving] = useState(false);

  const adopt = (s: CoinSettings) => {
    setSaved(s);
    setValue(String(s.coinValueMinor / 100));
    setPacks(s.packages.map(({ id, credits }) => ({ id, credits })));
  };

  useEffect(() => {
    api.getCoinSettings().then((res) => {
      if (res.ok && res.data) adopt(res.data);
      else toast(res.error ?? "Couldn't load coin settings");
    });
  }, []);

  const minor = toMinor(value);
  const valueChanged = saved !== null && minor !== saved.coinValueMinor;
  const packsChanged = useMemo(
    () =>
      saved !== null &&
      JSON.stringify(packs.map((p) => p.credits)) !== JSON.stringify(saved.packages.map((p) => p.credits)),
    [packs, saved],
  );
  const tooCheap = minor !== null ? packs.filter((p) => p.credits * minor < MIN_PACK_MINOR) : [];
  const error =
    minor === null
      ? "Enter an amount in rupees, like 1 or 0.50"
      : packs.length === 0
        ? "Keep at least one pack"
        : tooCheap.length
          ? `The ${tooCheap[0].credits}-coin pack would cost under ₹1`
          : null;
  const dirty = valueChanged || packsChanged;

  const addPack = () => {
    const n = Number(adding);
    if (!Number.isInteger(n) || n < 1 || packs.length >= 12) return;
    setPacks((p) => [...p, { credits: n }].sort((a, b) => a.credits - b.credits));
    setAdding("");
  };

  const save = async () => {
    if (error || minor === null) return;
    setSaving(true);
    const res = await api.updateCoinSettings({
      ...(valueChanged ? { coinValueMinor: minor } : {}),
      ...(packsChanged ? { packages: packs } : {}),
    });
    setSaving(false);
    if (res.ok && res.data) {
      adopt(res.data);
      toast("Coin settings saved");
    } else {
      toast(res.error ?? "Couldn't save coin settings");
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative overflow-hidden rounded-xl border border-border bg-card">
        {dirty && !error && <BorderBeam size={120} duration={7} className="opacity-80" />}
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.6fr)] lg:gap-10">
          <div>
            <h2 className="text-sm font-semibold">Coin value</h2>
            <label htmlFor="coin-value" className="mt-3 flex items-baseline gap-3">
              <span className="font-heading text-3xl font-semibold tracking-tight">1 coin =</span>
              <span className="relative inline-flex items-baseline">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-lg text-muted-foreground">
                  ₹
                </span>
                <Input
                  id="coin-value"
                  inputMode="decimal"
                  value={value}
                  disabled={!saved}
                  onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
                  aria-invalid={minor === null ? true : undefined}
                  aria-describedby="coin-value-hint"
                  className="h-12 w-32 pl-8 font-mono text-2xl tabular-nums"
                />
              </span>
            </label>
            <p id="coin-value-hint" className="mt-3 max-w-xs text-sm text-muted-foreground">
              Users pay this for every coin they buy. Creators get the same per coin when they withdraw,
              before the payout fee.
            </p>
          </div>

          <div>
            <h2 className="text-sm font-semibold">Coin packs</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">What users can buy in the app, priced from the coin value.</p>
            <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              <AnimatePresence initial={false}>
                {packs.map((p, i) => {
                  const price = minor !== null ? p.credits * minor : null;
                  const cheap = price !== null && price < MIN_PACK_MINOR;
                  return (
                    <motion.li
                      key={p.id ?? `new-${p.credits}-${i}`}
                      layout
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={{ duration: 0.18 }}
                      className={cn(
                        "group relative rounded-lg border border-border bg-muted/40 px-3 py-2.5",
                        cheap && "border-destructive/60",
                      )}
                    >
                      <p className="font-mono text-lg font-medium tabular-nums">
                        {p.credits.toLocaleString("en-IN")}
                        <span className="ml-1 font-sans text-xs font-normal text-muted-foreground">coins</span>
                      </p>
                      <motion.p
                        key={price ?? "none"}
                        initial={{ opacity: 0.3, y: 2 }}
                        animate={{ opacity: 1, y: 0 }}
                        className={cn("font-mono text-sm tabular-nums text-primary", cheap && "text-destructive")}
                      >
                        {price === null ? "–" : rupees(price)}
                      </motion.p>
                      <button
                        type="button"
                        aria-label={`Remove the ${p.credits}-coin pack`}
                        onClick={() => setPacks((all) => all.filter((_, j) => j !== i))}
                        className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md text-muted-foreground opacity-60 outline-none hover:bg-background hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
              {packs.length < 12 && (
                <li className="flex items-center gap-1 rounded-lg border border-dashed border-border px-2 py-2">
                  <Input
                    aria-label="Coins in the new pack"
                    inputMode="numeric"
                    placeholder="Coins"
                    value={adding}
                    disabled={!saved}
                    onChange={(e) => setAdding(e.target.value.replace(/\D/g, ""))}
                    onKeyDown={(e) => e.key === "Enter" && addPack()}
                    className="h-8 min-w-0 border-0 bg-transparent font-mono tabular-nums shadow-none focus-visible:ring-0"
                  />
                  <Button size="icon-sm" variant="ghost" aria-label="Add pack" onClick={addPack} disabled={!adding}>
                    <Plus aria-hidden />
                  </Button>
                </li>
              )}
            </ul>
          </div>
        </div>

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
                <p className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}>
                  {error ?? "Applies to new purchases and withdrawals. Orders already placed keep their price."}
                </p>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => saved && adopt(saved)} disabled={saving}>
                    Discard
                  </Button>
                  <Button size="sm" onClick={save} disabled={saving || Boolean(error)}>
                    {saving ? "Saving…" : "Save coin settings"}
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
